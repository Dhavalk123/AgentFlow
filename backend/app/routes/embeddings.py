from fastapi import APIRouter
from ..ai_core.embedding_service import generate_embedding
from ..auth.dependencies import AIRateLimitedUser
from ..schemas import (
    ErrorResponse,
    GenerateEmbeddingRequest,
    GenerateEmbeddingResponse,
)

router = APIRouter(tags=["Embeddings"])


@router.post(
    "/generate",
    response_model=GenerateEmbeddingResponse,
    summary="Generate text embedding",
    description="Generates a vector embedding for document indexing or query retrieval using Gemini.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid text or embedding purpose."},
        429: {"model": ErrorResponse, "description": "AI provider rate limit exceeded."},
        500: {"model": ErrorResponse, "description": "Missing API key or internal error."},
        502: {"model": ErrorResponse, "description": "AI provider error."},
    },
)
async def generate_embedding_route(
    payload: GenerateEmbeddingRequest,
    _current_user: AIRateLimitedUser,
) -> GenerateEmbeddingResponse:
    result = await generate_embedding(payload.text, purpose=payload.purpose)

    return GenerateEmbeddingResponse(
        embedding=result.embedding,
        model=result.model,
        dimensions=result.dimensions,
    )
