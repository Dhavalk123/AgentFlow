from fastapi import APIRouter
from ..ai_core.agent_service import run_agent
from ..schemas import AgentRunRequest, AgentRunResponse, ErrorResponse

router = APIRouter(tags=["Agents"])


@router.post(
    "/run",
    response_model=AgentRunResponse,
    summary="Execute a bounded tool-using AI agent",
    description=(
        "Runs a bounded Gemini function-calling loop over registered tools, optionally scoped to a "
        "single knowledge base, and returns the final answer alongside a sanitized execution trace."
    ),
    responses={
        400: {"model": ErrorResponse, "description": "Invalid task, maxSteps, or knowledgeBaseId."},
        404: {"model": ErrorResponse, "description": "Scoped knowledge base not found."},
        429: {"model": ErrorResponse, "description": "AI provider rate limit exceeded."},
        500: {"model": ErrorResponse, "description": "Missing API key or internal error."},
        502: {"model": ErrorResponse, "description": "AI provider error or empty response."},
        503: {"model": ErrorResponse, "description": "Database or AI provider unavailable."},
        504: {"model": ErrorResponse, "description": "AI provider request timed out."},
    },
)
async def run_agent_route(payload: AgentRunRequest) -> AgentRunResponse:
    result = await run_agent(payload.model_dump(exclude_none=True))
    return AgentRunResponse.model_validate(result)
