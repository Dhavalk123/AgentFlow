from fastapi import APIRouter
from ..ai_core.extractor_service import extract_data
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
async def extract_route(payload: ExtractRequest) -> ExtractResponse:
    result = await extract_data(payload.model_dump(exclude_none=True))
    return ExtractResponse.model_validate(result)
