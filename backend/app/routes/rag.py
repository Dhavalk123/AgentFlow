from fastapi import APIRouter
from ..ai_core.rag_service import answer_question_with_rag
from ..schemas import ErrorResponse, RagAskRequest, RagAskResponse

router = APIRouter(tags=["RAG"])


@router.post(
    "/ask",
    response_model=RagAskResponse,
    summary="Answer a question using RAG",
    description="Retrieves relevant document chunks, builds a grounded RAG prompt within LLM context limits, generates an answer with source citations, or returns insufficientContext=true without calling the LLM.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid question, chunks, retrieval options, or prompt limit exceeded."},
        429: {"model": ErrorResponse, "description": "AI provider rate limit exceeded."},
        500: {"model": ErrorResponse, "description": "Missing API key or internal error."},
        502: {"model": ErrorResponse, "description": "Invalid source citation, vector mismatch, or AI provider error."},
        503: {"model": ErrorResponse, "description": "AI provider temporarily unavailable."},
        504: {"model": ErrorResponse, "description": "AI provider request timed out."},
    },
)
async def rag_ask_route(payload: RagAskRequest) -> RagAskResponse:
    result = await answer_question_with_rag(payload.model_dump(exclude_none=True))
    return RagAskResponse.model_validate(result)
