from types import SimpleNamespace
from google.genai import errors as genai_errors
import httpx
import pytest
from app.ai_core.errors import LLMServiceError
from app.ai_core.llm_service import (
    DEFAULT_REQUEST_TIMEOUT_MS,
    DEFAULT_RETRY_ATTEMPTS,
    MAX_PROMPT_LENGTH,
    MAX_SYSTEM_INSTRUCTION_LENGTH,
    RETRYABLE_STATUS_CODES,
    build_http_options,
    generate_ai_response,
    map_provider_error,
)


def _install_mock_client(monkeypatch: pytest.MonkeyPatch, generate_impl):
    """Installs a lightweight fake genai.Client on llm_service for offline tests."""
    recorded: dict[str, object] = {"closed": False}

    class FakeAioModels:
        async def generate_content(self, **kwargs):
            recorded["call_kwargs"] = kwargs
            return await generate_impl(**kwargs)

    class FakeAio:
        def __init__(self) -> None:
            self.models = FakeAioModels()

        async def aclose(self) -> None:
            recorded["closed"] = True

    class FakeClient:
        def __init__(self, *, api_key=None, http_options=None, **_kwargs) -> None:
            recorded["api_key"] = api_key
            recorded["http_options"] = http_options
            self.aio = FakeAio()

    monkeypatch.setattr("app.ai_core.llm_service.genai.Client", FakeClient)
    return recorded


def test_build_http_options_uses_bounded_transient_retries() -> None:
    opts = build_http_options()
    assert opts.timeout == DEFAULT_REQUEST_TIMEOUT_MS
    assert opts.retry_options is not None
    assert opts.retry_options.attempts == DEFAULT_RETRY_ATTEMPTS
    assert opts.retry_options.http_status_codes == list(RETRYABLE_STATUS_CODES)
    assert set(opts.retry_options.http_status_codes) == {429, 503}


@pytest.mark.anyio
async def test_validates_inputs_before_api_key_or_client_creation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client_created = False

    def fail_if_called(**_kwargs):
        nonlocal client_created
        client_created = True
        raise AssertionError("genai.Client should not be created on invalid input")

    monkeypatch.setattr("app.ai_core.llm_service.genai.Client", fail_if_called)

    invalid_calls = [
        (123, None),
        ("", None),
        ("   \n  ", None),
        ("a" * (MAX_PROMPT_LENGTH + 1), None),
        ("Valid prompt", 456),
        ("Valid prompt", "b" * (MAX_SYSTEM_INSTRUCTION_LENGTH + 1)),
    ]

    for prompt, system in invalid_calls:
        with pytest.raises(LLMServiceError) as exc_info:
            await generate_ai_response(prompt, system)  # type: ignore[arg-type]
        assert exc_info.value.code == "INVALID_INPUT"
        assert exc_info.value.status_code == 400

    assert client_created is False


@pytest.mark.anyio
async def test_missing_api_key_raises_500_without_calling_provider(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GOOGLE_GENERATIVE_AI_API_KEY", "   ")

    def fail_if_called(**_kwargs):
        raise AssertionError("genai.Client should not be created without API key")

    monkeypatch.setattr("app.ai_core.llm_service.genai.Client", fail_if_called)

    with pytest.raises(LLMServiceError) as exc_info:
        await generate_ai_response("Hello Gemini")

    assert exc_info.value.code == "MISSING_API_KEY"
    assert exc_info.value.status_code == 500


@pytest.mark.anyio
async def test_generate_ai_response_succeeds_and_closes_async_client(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GOOGLE_GENERATIVE_AI_API_KEY", "test-secret-key")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

    async def fake_generate(**_kwargs):
        return SimpleNamespace(text="  API stands for Application Programming Interface.  ")

    recorded = _install_mock_client(monkeypatch, fake_generate)

    result = await generate_ai_response("  Explain APIs.  ", "  Be concise.  ")

    assert result.text == "API stands for Application Programming Interface."
    assert result.model == "gemini-3.5-flash-lite"
    assert recorded["closed"] is True
    assert recorded["api_key"] == "test-secret-key"

    call_kwargs = recorded["call_kwargs"]
    assert call_kwargs["model"] == "gemini-3.5-flash-lite"
    assert call_kwargs["contents"] == "Explain APIs."
    assert call_kwargs["config"].system_instruction == "Be concise."

    http_options = recorded["http_options"]
    assert http_options.retry_options.attempts == 2
    assert http_options.retry_options.http_status_codes == [429, 503]


@pytest.mark.anyio
async def test_handles_empty_and_blocked_ai_responses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GOOGLE_GENERATIVE_AI_API_KEY", "test-secret-key")

    async def empty_generate(**_kwargs):
        return SimpleNamespace(text="   ")

    _install_mock_client(monkeypatch, empty_generate)
    with pytest.raises(LLMServiceError) as empty_exc:
        await generate_ai_response("Hello")
    assert empty_exc.value.code == "PROVIDER_ERROR"
    assert empty_exc.value.status_code == 502

    class BlockedResponse:
        @property
        def text(self):
            raise ValueError("Response blocked by safety filters")

    async def blocked_generate(**_kwargs):
        return BlockedResponse()

    _install_mock_client(monkeypatch, blocked_generate)
    with pytest.raises(LLMServiceError) as blocked_exc:
        await generate_ai_response("Hello")
    assert blocked_exc.value.code == "PROVIDER_ERROR"
    assert blocked_exc.value.status_code == 502


@pytest.mark.anyio
async def test_handles_provider_errors_timeouts_and_hides_credentials(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    secret_key = "SUPER_SECRET_TEST_KEY_98765"
    monkeypatch.setenv("GOOGLE_GENERATIVE_AI_API_KEY", secret_key)

    cases: list[tuple[Exception, int, str]] = [
        (
            genai_errors.APIError(429, {"error": {"message": f"Quota exceeded for {secret_key}"}}),
            429,
            "RATE_LIMIT",
        ),
        (
            genai_errors.APIError(503, {"error": {"message": "Service unavailable"}}),
            503,
            "PROVIDER_UNAVAILABLE",
        ),
        (
            genai_errors.APIError(504, {"error": {"message": "Deadline exceeded"}}),
            504,
            "PROVIDER_TIMEOUT",
        ),
        (
            genai_errors.APIError(401, {"error": {"message": f"Invalid key {secret_key}"}}),
            502,
            "PROVIDER_AUTH_ERROR",
        ),
        (
            genai_errors.APIError(403, {"error": {"message": "Permission denied"}}),
            502,
            "PROVIDER_AUTH_ERROR",
        ),
        (
            genai_errors.APIError(400, {"error": {"message": "Bad model"}}),
            502,
            "PROVIDER_ERROR",
        ),
        (TimeoutError("Connection timed out"), 504, "PROVIDER_TIMEOUT"),
        (httpx.ReadTimeout("Read timed out"), 504, "PROVIDER_TIMEOUT"),
    ]

    for raised_exc, expected_status, expected_code in cases:
        caplog.clear()

        async def failing_generate(**_kwargs):
            raise raised_exc

        recorded = _install_mock_client(monkeypatch, failing_generate)

        with pytest.raises(LLMServiceError) as exc_info:
            await generate_ai_response("Hello")

        assert exc_info.value.status_code == expected_status
        assert exc_info.value.code == expected_code
        assert secret_key not in exc_info.value.message
        assert secret_key not in caplog.text
        assert recorded["closed"] is True


def test_map_provider_error_string_fallbacks() -> None:
    timeout_err = map_provider_error(RuntimeError("upstream request timed out"))
    assert timeout_err.status_code == 504
    assert timeout_err.code == "PROVIDER_TIMEOUT"

    unavailable_err = map_provider_error(RuntimeError("503 service overloaded"))
    assert unavailable_err.status_code == 503
    assert unavailable_err.code == "PROVIDER_UNAVAILABLE"
