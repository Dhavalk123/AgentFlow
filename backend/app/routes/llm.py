from fastapi import APIRouter
from ..ai_core.errors import LLMServiceError
from ..ai_core.execution_history_service import (
    ExecutionOutcome,
    build_safe_prompt_preview,
    track_top_level_execution,
)
from ..ai_core.llm_service import (
    MAX_PROMPT_LENGTH,
    MAX_SYSTEM_INSTRUCTION_LENGTH,
    generate_ai_response,
)
from ..auth.dependencies import AIRateLimitedUser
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
async def generate_text_route(
    payload: GenerateTextRequest,
    current_user: AIRateLimitedUser,
) -> GenerateTextResponse:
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

    trimmed_prompt = payload.prompt.strip()
    sys_len = len(payload.systemInstruction.strip()) if payload.systemInstruction else 0
    result = await track_top_level_execution(
        execution_type="llm_generation",
        operation_name="generate_text",
        user_id=current_user.id,
        input_metadata={
            "promptLength": len(trimmed_prompt),
            "promptPreview": build_safe_prompt_preview(trimmed_prompt),
            "hasSystemInstruction": payload.systemInstruction is not None,
            "systemInstructionLength": sys_len,
        },
        operation=lambda: generate_ai_response(payload.prompt, payload.systemInstruction),
        outcome_extractor=lambda res: ExecutionOutcome(
            status="completed",
            model=res.model,
            output_preview=res.text,
            metrics={"outputCharacters": len(res.text)},
        ),
    )
    return GenerateTextResponse(text=result.text, model=result.model)
