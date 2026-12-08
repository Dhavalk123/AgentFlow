import math
from google.genai import errors as genai_errors
import pytest
from app.ai_core.embedding_service import (
    EmbeddingProviderInput,
    MAX_EMBEDDING_BATCH_SIZE,
    MAX_EMBEDDING_TEXT_LENGTH,
    generate_embedding,
    generate_embeddings,
)
from app.ai_core.errors import LLMServiceError


@pytest.mark.anyio
async def test_single_embedding_with_mock_provider() -> None:
    captured_values: list[str] = []
    captured_task = ""

    async def mock_embed_batch(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        nonlocal captured_values, captured_task
        captured_values = provider_input.values
        captured_task = provider_input.task_type
        return [[0.25, 0.5, 0.75]]

    result = await generate_embedding(
        "AgentFlow semantic search",
        purpose="query",
        embed_batch_fn=mock_embed_batch,
    )

    assert captured_values == ["AgentFlow semantic search"]
    assert captured_task == "RETRIEVAL_QUERY"
    assert result.embedding == [0.25, 0.5, 0.75]
    assert result.dimensions == 3
    assert result.purpose == "query"
    assert len(result.model) > 0


@pytest.mark.anyio
async def test_batch_embeddings_preserve_order_and_document_task_type() -> None:
    captured_task = ""

    async def mock_embed_batch(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        nonlocal captured_task
        captured_task = provider_input.task_type
        return [[idx + 1.0, (idx + 1.0) * 10.0] for idx in range(len(provider_input.values))]

    result = await generate_embeddings(
        ["first", "second", "third"],
        purpose="document",
        embed_batch_fn=mock_embed_batch,
    )

    assert captured_task == "RETRIEVAL_DOCUMENT"
    assert result.dimensions == 2
    assert result.embeddings == [[1.0, 10.0], [2.0, 20.0], [3.0, 30.0]]


@pytest.mark.anyio
async def test_validates_inputs_before_calling_provider() -> None:
    called = False

    async def mock_embed_batch(_input: EmbeddingProviderInput) -> list[list[float]]:
        nonlocal called
        called = True
        return [[1.0, 0.0]]

    with pytest.raises(LLMServiceError) as exc1:
        await generate_embedding("   ", embed_batch_fn=mock_embed_batch)
    assert exc1.value.code == "INVALID_INPUT"

    with pytest.raises(LLMServiceError) as exc2:
        await generate_embedding(
            "a" * (MAX_EMBEDDING_TEXT_LENGTH + 1), embed_batch_fn=mock_embed_batch
        )
    assert exc2.value.code == "INVALID_INPUT"

    with pytest.raises(LLMServiceError) as exc3:
        await generate_embedding(
            "Valid", purpose="clustering", embed_batch_fn=mock_embed_batch  # type: ignore[arg-type]
        )
    assert exc3.value.code == "INVALID_INPUT"

    with pytest.raises(LLMServiceError) as exc4:
        await generate_embeddings([], embed_batch_fn=mock_embed_batch)
    assert exc4.value.code == "INVALID_INPUT"

    with pytest.raises(LLMServiceError) as exc5:
        await generate_embeddings(
            ["item"] * (MAX_EMBEDDING_BATCH_SIZE + 1), embed_batch_fn=mock_embed_batch
        )
    assert exc5.value.code == "INVALID_INPUT"

    assert called is False


@pytest.mark.anyio
async def test_rejects_malformed_inconsistent_and_zero_vectors() -> None:
    malformed: list[list[list[float]]] = [
        [],
        [[1.0, 2.0]],
        [[], [1.0, 2.0]],
        [[1.0, 2.0], [1.0, 2.0, 3.0]],
        [[1.0, math.nan], [1.0, 2.0]],
        [[0.0, 0.0], [1.0, 2.0]],
    ]

    for vectors in malformed:
        async def mock_embed_batch(_input: EmbeddingProviderInput, out=vectors) -> list[list[float]]:
            return out

        with pytest.raises(LLMServiceError) as exc_info:
            await generate_embeddings(["one", "two"], embed_batch_fn=mock_embed_batch)
        assert exc_info.value.code == "PROVIDER_ERROR"
        assert exc_info.value.status_code == 502


@pytest.mark.anyio
async def test_maps_provider_rate_limit_and_auth_errors() -> None:
    async def raise_429(_input: EmbeddingProviderInput) -> list[list[float]]:
        raise genai_errors.APIError(429, {"error": {"message": "Quota exceeded"}})

    with pytest.raises(LLMServiceError) as exc429:
        await generate_embedding("hello", embed_batch_fn=raise_429)
    assert exc429.value.code == "RATE_LIMIT"
    assert exc429.value.status_code == 429

    async def raise_403(_input: EmbeddingProviderInput) -> list[list[float]]:
        raise genai_errors.APIError(403, {"error": {"message": "Forbidden"}})

    with pytest.raises(LLMServiceError) as exc403:
        await generate_embedding("hello", embed_batch_fn=raise_403)
    assert exc403.value.code == "PROVIDER_AUTH_ERROR"
    assert exc403.value.status_code == 502

    async def raise_503(_input: EmbeddingProviderInput) -> list[list[float]]:
        raise genai_errors.APIError(503, {"error": {"message": "Unavailable"}})

    with pytest.raises(LLMServiceError) as exc503:
        await generate_embedding("hello", embed_batch_fn=raise_503)
    assert exc503.value.code == "PROVIDER_UNAVAILABLE"
    assert exc503.value.status_code == 503

    async def raise_timeout(_input: EmbeddingProviderInput) -> list[list[float]]:
        raise TimeoutError("Timed out")

    with pytest.raises(LLMServiceError) as exc_to:
        await generate_embedding("hello", embed_batch_fn=raise_timeout)
    assert exc_to.value.code == "PROVIDER_TIMEOUT"
    assert exc_to.value.status_code == 504


@pytest.mark.anyio
async def test_default_embedding_client_uses_bounded_retry_options(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from types import SimpleNamespace

    monkeypatch.setenv("GOOGLE_GENERATIVE_AI_API_KEY", "test-embed-key")
    recorded: dict[str, object] = {"closed": False}

    class FakeAioModels:
        async def embed_content(self, **_kwargs):
            return SimpleNamespace(embeddings=[SimpleNamespace(values=[0.5, 0.5])])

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

    monkeypatch.setattr("app.ai_core.embedding_service.genai.Client", FakeClient)

    result = await generate_embedding("hello", purpose="document")
    assert result.dimensions == 2
    assert recorded["closed"] is True
    http_options = recorded["http_options"]
    assert http_options.retry_options.attempts == 2
    assert http_options.retry_options.http_status_codes == [429, 503]

