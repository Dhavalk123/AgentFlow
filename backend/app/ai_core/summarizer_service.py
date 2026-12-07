from typing import Any, Awaitable, Callable
from .errors import LLMServiceError
from .llm_service import LLMResponse, generate_ai_response
from .prompt_service import render_prompt

LLMGeneratorFn = Callable[[str, str | None], Awaitable[LLMResponse]]


def count_words(text: str) -> int:
    """Counts whitespace-separated words deterministically."""
    trimmed = text.strip()
    if not trimmed:
        return 0
    return len(trimmed.split())


def calculate_reduction_percentage(
    original_word_count: int, summary_word_count: int
) -> float:
    """Calculates percentage reduction rounded to 2 decimals, clamped at 0."""
    if original_word_count <= 0:
        return 0.0
    raw_reduction = (
        (original_word_count - summary_word_count) / original_word_count
    ) * 100.0
    return max(0.0, round(raw_reduction, 2))


async def summarize_text(
    params: dict[str, Any],
    generate_fn: LLMGeneratorFn | None = None,
) -> dict[str, Any]:
    """Summarizes text using the summarization prompt template and core LLM service."""
    rendered = render_prompt("summarization", params)
    generator = generate_fn or generate_ai_response
    llm_response = await generator(rendered.prompt, rendered.system_instruction)

    summary = llm_response.text.strip()
    if not summary:
        raise LLMServiceError(
            "AI provider returned an empty summary.",
            502,
            "PROVIDER_ERROR",
        )

    original_word_count = count_words(str(params["text"]))
    summary_word_count = count_words(summary)
    reduction_percentage = calculate_reduction_percentage(
        original_word_count, summary_word_count
    )

    return {
        "summary": summary,
        "model": llm_response.model,
        "originalWordCount": original_word_count,
        "summaryWordCount": summary_word_count,
        "reductionPercentage": reduction_percentage,
    }

