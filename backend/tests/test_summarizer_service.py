import pytest
from app.ai_core.errors import LLMServiceError, PromptServiceError
from app.ai_core.llm_service import LLMResponse, MAX_PROMPT_LENGTH
from app.ai_core.summarizer_service import (
    calculate_reduction_percentage,
    count_words,
    summarize_text,
)


def test_word_count_and_reduction_percentage() -> None:
    assert count_words("") == 0
    assert count_words("   \n\t  ") == 0
    assert count_words("one two   three\nfour") == 4

    assert calculate_reduction_percentage(20, 5) == 75.0
    assert calculate_reduction_percentage(8, 3) == 62.5
    assert calculate_reduction_percentage(5, 5) == 0.0
    assert calculate_reduction_percentage(2, 6) == 0.0
    assert calculate_reduction_percentage(0, 0) == 0.0


@pytest.mark.anyio
async def test_summarize_text_composes_prompt_and_mock_llm() -> None:
    captured_prompt = ""
    captured_system: str | None = None

    async def mock_generate(prompt: str, system: str | None) -> LLMResponse:
        nonlocal captured_prompt, captured_system
        captured_prompt = prompt
        captured_system = system
        return LLMResponse(text="  - Modular AI workflow platform.  ", model="mock-gemini")

    input_text = (
        "AgentFlow is a modular AI workflow automation platform designed for "
        "clarity and extensibility across backend modules."
    )
    result = await summarize_text(
        {
            "text": input_text,
            "length": "short",
            "tone": "concise",
            "format": "bullets",
        },
        generate_fn=mock_generate,
    )

    assert "<source_data>" in captured_prompt
    assert input_text in captured_prompt
    assert captured_system is not None
    assert "Rely strictly on facts stated in <source_data>" in captured_system
    assert "never invent information" in captured_system

    assert result == {
        "summary": "- Modular AI workflow platform.",
        "model": "mock-gemini",
        "originalWordCount": 16,
        "summaryWordCount": 5,
        "reductionPercentage": 68.75,
    }


@pytest.mark.anyio
async def test_summarize_rejects_invalid_input_before_calling_llm() -> None:
    called = False

    async def mock_generate(_p: str, _s: str | None) -> LLMResponse:
        nonlocal called
        called = True
        return LLMResponse(text="unused", model="mock")

    for bad_params in [
        {"text": "   "},
        {"text": "Valid", "length": "giant"},
        {"text": "a" * MAX_PROMPT_LENGTH},
    ]:
        with pytest.raises(PromptServiceError):
            await summarize_text(bad_params, generate_fn=mock_generate)

    assert called is False


@pytest.mark.anyio
async def test_summarize_propagates_llm_errors_and_empty_output() -> None:
    async def rate_limit_fn(_p: str, _s: str | None) -> LLMResponse:
        raise LLMServiceError("Rate limited", 429, "RATE_LIMIT")

    with pytest.raises(LLMServiceError) as exc_info:
        await summarize_text({"text": "Sample text."}, generate_fn=rate_limit_fn)
    assert exc_info.value.code == "RATE_LIMIT"
    assert exc_info.value.status_code == 429

    async def empty_fn(_p: str, _s: str | None) -> LLMResponse:
        return LLMResponse(text="   ", model="mock")

    with pytest.raises(LLMServiceError) as empty_exc:
        await summarize_text({"text": "Sample text."}, generate_fn=empty_fn)
    assert empty_exc.value.code == "PROVIDER_ERROR"
    assert empty_exc.value.status_code == 502

