from fastapi import APIRouter
from ..ai_core.summarizer_service import summarize_text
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
async def summarize_route(payload: SummarizeRequest) -> SummarizeResponse:
    result = await summarize_text(payload.model_dump(exclude_none=True))
    return SummarizeResponse.model_validate(result)
