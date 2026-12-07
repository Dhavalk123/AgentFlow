from datetime import datetime, timezone
from fastapi import APIRouter
from ..schemas import HealthResponse

router = APIRouter(tags=["Health"])


@router.get(
    "",
    response_model=HealthResponse,
    summary="Check backend health",
    description="Returns the current service status, message, and UTC timestamp.",
)
@router.get("/", response_model=HealthResponse, include_in_schema=False)
async def health_check() -> HealthResponse:
    timestamp = (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )
    return HealthResponse(
        status="ok",
        message="AgentFlow backend is running",
        timestamp=timestamp,
    )
