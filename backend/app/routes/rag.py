from fastapi import APIRouter
from ..ai_core.execution_history_service import (
    ExecutionOutcome,
    build_safe_prompt_preview,
    track_top_level_execution,
)
from ..ai_core.rag_service import answer_question_with_rag
from ..auth.dependencies import AIRateLimitedUser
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
async def rag_ask_route(
    payload: RagAskRequest,
    current_user: AIRateLimitedUser,
) -> RagAskResponse:
    params = payload.model_dump(exclude_none=True)
    result = await track_top_level_execution(
        execution_type="rag",
        operation_name="rag_ask",
        user_id=current_user.id,
        input_metadata={
            "questionLength": len(payload.question.strip()),
            "questionPreview": build_safe_prompt_preview(payload.question),
            "chunkCount": len(payload.chunks) if payload.chunks is not None else None,
            "textLength": len(payload.text.strip()) if payload.text is not None else None,
            "topK": payload.topK,
            "minScore": payload.minScore,
            "tone": payload.tone,
        },
        operation=lambda: answer_question_with_rag(params),
        outcome_extractor=lambda res: ExecutionOutcome(
            status="completed",
            model=res.get("model"),
            output_preview=res.get("answer"),
            metrics={
                "retrievedChunks": res.get("retrievedChunks"),
                "usedChunks": res.get("usedChunks"),
                "sourceReferenceCount": len(res.get("sourceReferences") or []),
                "insufficientContext": bool(res.get("insufficientContext", False)),
            },
        ),
    )
    return RagAskResponse.model_validate(result)
