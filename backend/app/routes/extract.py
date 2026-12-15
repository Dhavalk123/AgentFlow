from fastapi import APIRouter
from ..ai_core.execution_history_service import (
    ExecutionOutcome,
    build_safe_prompt_preview,
    track_top_level_execution,
)
from ..ai_core.extractor_service import extract_data
from ..auth.dependencies import AIRateLimitedUser
from ..schemas import ErrorResponse, ExtractRequest, ExtractResponse

router = APIRouter(tags=["Extraction"])


@router.post(
    "",
    response_model=ExtractResponse,
    summary="Extract structured JSON fields",
    description="Extracts requested fields from source text into a validated JSON object using null for missing values.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid input or unsafe field names."},
        429: {"model": ErrorResponse, "description": "AI provider rate limit exceeded."},
        500: {"model": ErrorResponse, "description": "Missing API key or internal error."},
        502: {"model": ErrorResponse, "description": "Malformed AI JSON output or provider error."},
    },
)
@router.post("/", response_model=ExtractResponse, include_in_schema=False)
async def extract_route(
    payload: ExtractRequest,
    current_user: AIRateLimitedUser,
) -> ExtractResponse:
    params = payload.model_dump(exclude_none=True)
    result = await track_top_level_execution(
        execution_type="extraction",
        operation_name="extract_structured_data",
        user_id=current_user.id,
        input_metadata={
            "textLength": len(payload.text.strip()),
            "textPreview": build_safe_prompt_preview(payload.text),
            "fields": list(payload.fields),
            "fieldTypes": dict(payload.fieldTypes) if payload.fieldTypes else None,
            "tone": payload.tone,
        },
        operation=lambda: extract_data(params),
        outcome_extractor=lambda res: ExecutionOutcome(
            status="completed",
            model=res.get("model"),
            output_preview=res.get("data"),
            metrics={
                "extractedFieldCount": res.get("extractedFields", 0),
                "missingFieldCount": len(res.get("missingFields") or []),
            },
        ),
    )
    return ExtractResponse.model_validate(result)
