from fastapi import APIRouter
from ..ai_core.execution_history_service import (
    ExecutionOutcome,
    build_safe_prompt_preview,
    track_top_level_execution,
)
from ..ai_core.summarizer_service import summarize_text
from ..auth.dependencies import AIRateLimitedUser
from ..schemas import ErrorResponse, SummarizeRequest, SummarizeResponse

router = APIRouter(tags=["Summarization"])


@router.post(
    "",
    response_model=SummarizeResponse,
    summary="Summarize text",
    description="Summarizes source text using the summarization template and returns deterministic word-count statistics.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid summarization parameters."},
        429: {"model": ErrorResponse, "description": "AI provider rate limit exceeded."},
        500: {"model": ErrorResponse, "description": "Missing API key or internal error."},
        502: {"model": ErrorResponse, "description": "AI provider error."},
    },
)
@router.post("/", response_model=SummarizeResponse, include_in_schema=False)
async def summarize_route(
    payload: SummarizeRequest,
    current_user: AIRateLimitedUser,
) -> SummarizeResponse:
    params = payload.model_dump(exclude_none=True)
    result = await track_top_level_execution(
        execution_type="summarization",
        operation_name="summarize_text",
        user_id=current_user.id,
        input_metadata={
            "textLength": len(payload.text.strip()),
            "textPreview": build_safe_prompt_preview(payload.text),
            "length": payload.length,
            "tone": payload.tone,
            "format": payload.format,
        },
        operation=lambda: summarize_text(params),
        outcome_extractor=lambda res: ExecutionOutcome(
            status="completed",
            model=res.get("model"),
            output_preview=res.get("summary"),
            metrics={
                "originalWordCount": res.get("originalWordCount"),
                "summaryWordCount": res.get("summaryWordCount"),
                "reductionPercentage": res.get("reductionPercentage"),
            },
        ),
    )
    return SummarizeResponse.model_validate(result)
