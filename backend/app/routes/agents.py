from fastapi import APIRouter
from ..ai_core.agent_service import run_agent
from ..ai_core.execution_history_service import (
    ExecutionOutcome,
    build_safe_prompt_preview,
    track_top_level_execution,
)
from ..auth.dependencies import AIRateLimitedUser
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
async def run_agent_route(
    payload: AgentRunRequest,
    current_user: AIRateLimitedUser,
) -> AgentRunResponse:
    params = payload.model_dump(exclude_none=True)
    result = await track_top_level_execution(
        execution_type="agent",
        operation_name="run_agent",
        user_id=current_user.id,
        knowledge_base_id=payload.knowledgeBaseId,
        input_metadata={
            "taskLength": len(payload.task.strip()),
            "taskPreview": build_safe_prompt_preview(payload.task),
            "maxSteps": payload.maxSteps,
        },
        operation=lambda: run_agent(params, user_id=current_user.id),
        outcome_extractor=lambda res: ExecutionOutcome(
            status=str(res.get("status") or "completed"),
            model=res.get("model"),
            output_preview=res.get("answer"),
            metrics={
                "stepsExecuted": res.get("stepsExecuted"),
                "totalToolCalls": res.get("totalToolCalls"),
                "sourceReferenceCount": len(res.get("sourceReferences") or []),
                "retrievedSourceCount": len(res.get("sources") or []),
                "agentStatus": res.get("status"),
            },
        ),
    )
    return AgentRunResponse.model_validate(result)
