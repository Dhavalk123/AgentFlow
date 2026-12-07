from fastapi import APIRouter
from ..ai_core.errors import LLMServiceError
from ..ai_core.llm_service import (
    MAX_PROMPT_LENGTH,
    MAX_SYSTEM_INSTRUCTION_LENGTH,
    generate_ai_response,
)
from ..schemas import ErrorResponse, GenerateTextRequest, GenerateTextResponse

router = APIRouter(tags=["LLM"])


@router.post(
    "/generate",
    response_model=GenerateTextResponse,
    summary="Generate text with Gemini",
    description="Sends a prompt and optional system instruction to the configured Gemini model.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid prompt or JSON payload."},
        429: {"model": ErrorResponse, "description": "AI provider rate limit exceeded."},
        500: {"model": ErrorResponse, "description": "Missing API key or internal error."},
        502: {"model": ErrorResponse, "description": "AI provider error."},
    },
)
async def generate_text_route(payload: GenerateTextRequest) -> GenerateTextResponse:
    if not payload.prompt.strip():
        raise LLMServiceError(
            'A non-empty string "prompt" is required.',
            400,
            "INVALID_INPUT",
        )

    if len(payload.prompt.strip()) > MAX_PROMPT_LENGTH:
        raise LLMServiceError(
            f"Prompt exceeds maximum length of {MAX_PROMPT_LENGTH} characters.",
            400,
            "INVALID_INPUT",
        )

    if (
        payload.systemInstruction is not None
        and len(payload.systemInstruction.strip()) > MAX_SYSTEM_INSTRUCTION_LENGTH
    ):
        raise LLMServiceError(
            f"System instruction exceeds maximum length of {MAX_SYSTEM_INSTRUCTION_LENGTH} characters.",
            400,
            "INVALID_INPUT",
        )

    result = await generate_ai_response(payload.prompt, payload.systemInstruction)
    return GenerateTextResponse(text=result.text, model=result.model)
