from fastapi import APIRouter
from ..ai_core.retrieval_service import retrieve_relevant_chunks
from ..auth.dependencies import AIRateLimitedUser
from ..schemas import (
    ErrorResponse,
    RetrievalSearchRequest,
    RetrievalSearchResponse,
)

router = APIRouter(tags=["Retrieval"])


@router.post(
    "/search",
    response_model=RetrievalSearchResponse,
    summary="Semantic chunk search",
    description="Splits source text into chunks, embeds chunks and query, and returns top-ranked chunks by cosine similarity.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid query, chunk options, or chunk limit exceeded."},
        429: {"model": ErrorResponse, "description": "AI provider rate limit exceeded."},
        500: {"model": ErrorResponse, "description": "Missing API key or internal error."},
        502: {"model": ErrorResponse, "description": "Incompatible vectors or AI provider error."},
    },
)
async def retrieval_search_route(
    payload: RetrievalSearchRequest,
    _current_user: AIRateLimitedUser,
) -> RetrievalSearchResponse:
    result = await retrieve_relevant_chunks(payload.model_dump(exclude_none=True))
    return RetrievalSearchResponse.model_validate(result)
