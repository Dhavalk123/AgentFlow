from fastapi import APIRouter
from ..ai_core.errors import PromptServiceError
from ..ai_core.prompt_service import list_prompt_templates, render_prompt
from ..auth.dependencies import CurrentUser
from ..schemas import (
    ErrorResponse,
    PromptTemplatesListResponse,
    RenderPromptRequest,
    RenderPromptResponse,
)

router = APIRouter(tags=["Prompts"])


@router.get(
    "/templates",
    response_model=PromptTemplatesListResponse,
    summary="List prompt templates",
    description="Lists all registered prompt templates and their parameter schemas.",
)
async def list_templates_route(_current_user: CurrentUser) -> PromptTemplatesListResponse:
    return PromptTemplatesListResponse.model_validate(
        {"templates": list_prompt_templates()}
    )


@router.post(
    "/render",
    response_model=RenderPromptResponse,
    response_model_exclude_none=True,
    summary="Render and preview a prompt template",
    description="Validates template parameters and renders a prompt without calling the Gemini API.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid parameters or prompt length."},
        404: {"model": ErrorResponse, "description": "Template not found."},
    },
)
async def render_prompt_route(
    payload: RenderPromptRequest,
    _current_user: CurrentUser,
) -> RenderPromptResponse:
    if not payload.templateId.strip():
        raise PromptServiceError(
            'A non-empty string "templateId" is required.',
            400,
            "INVALID_PARAMETERS",
        )

    normalized_id = payload.templateId.strip()
    rendered = render_prompt(normalized_id, payload.params)

    return RenderPromptResponse(
        templateId=normalized_id,
        prompt=rendered.prompt,
        systemInstruction=rendered.system_instruction,
    )
