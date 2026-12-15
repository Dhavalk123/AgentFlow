from fastapi import APIRouter
from ..ai_core.agent_team_service import run_agent_team, validate_agent_team
from ..ai_core.execution_history_service import (
    ExecutionOutcome,
    build_safe_prompt_preview,
    track_top_level_execution,
)
from ..ai_core.team_templates import list_agent_team_templates
from ..auth.dependencies import AIRateLimitedUser, CurrentUser
from ..schemas import (
    AgentTeamDefinitionSchema,
    AgentTeamRunRequest,
    AgentTeamRunResponse,
    AgentTeamTemplateListResponse,
    AgentTeamValidateResponse,
    ErrorResponse,
)

router = APIRouter(tags=["Agent Teams"])


@router.get(
    "/templates",
    response_model=AgentTeamTemplateListResponse,
    summary="List built-in multi-agent team templates",
    description="Returns specialized sequential multi-agent team templates ready for validation or execution.",
)
async def list_agent_team_templates_route(
    _current_user: CurrentUser,
) -> AgentTeamTemplateListResponse:
    templates = list_agent_team_templates()
    return AgentTeamTemplateListResponse.model_validate(
        {"templates": templates, "totalTemplates": len(templates)}
    )


@router.post(
    "/validate",
    response_model=AgentTeamValidateResponse,
    summary="Validate a multi-agent team definition",
    description="Validates team structure, unique agent IDs, allowed tools, step limits, and knowledge base scope.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid team definition, unknown tool, or bad scope."},
    },
)
async def validate_agent_team_route(
    payload: AgentTeamDefinitionSchema,
    _current_user: CurrentUser,
) -> AgentTeamValidateResponse:
    result = validate_agent_team(payload.model_dump(exclude_none=True))
    return AgentTeamValidateResponse.model_validate(
        {
            "valid": result.valid,
            "name": result.definition.name,
            "description": result.definition.description,
            "knowledgeBaseId": result.definition.knowledge_base_id,
            "agentCount": result.agent_count,
            "agentIds": list(result.agent_ids),
            "warnings": list(result.warnings),
        }
    )


@router.post(
    "/run",
    response_model=AgentTeamRunResponse,
    summary="Execute a bounded sequential multi-agent team",
    description=(
        "Executes specialized agents sequentially within aggregate iteration, tool-call, and wall-clock limits, "
        "passing bounded untrusted handoff context and preserving canonical citations."
    ),
    responses={
        400: {"model": ErrorResponse, "description": "Invalid team definition, task, or tool permission."},
        404: {"model": ErrorResponse, "description": "Team-scoped knowledge base not found."},
        502: {"model": ErrorResponse, "description": "Unrecoverable provider or invalid citation failure."},
        503: {"model": ErrorResponse, "description": "Database or AI provider unavailable."},
    },
)
async def run_agent_team_route(
    payload: AgentTeamRunRequest,
    current_user: AIRateLimitedUser,
) -> AgentTeamRunResponse:
    team_dict = payload.team.model_dump(exclude_none=True)
    result = await track_top_level_execution(
        execution_type="agent_team",
        operation_name=payload.team.name.strip() or "agent_team",
        user_id=current_user.id,
        knowledge_base_id=payload.team.knowledgeBaseId,
        input_metadata={
            "teamName": payload.team.name.strip(),
            "agentCount": len(payload.team.agents),
            "taskLength": len(payload.task.strip()),
            "taskPreview": build_safe_prompt_preview(payload.task),
        },
        operation=lambda: run_agent_team(team_dict, payload.task, user_id=current_user.id),
        outcome_extractor=lambda res: ExecutionOutcome(
            status=str(res.get("status") or "completed"),
            model=next(
                (m.get("model") for m in reversed(res.get("agentResults") or []) if m.get("model")),
                None,
            ),
            output_preview=res.get("finalAnswer"),
            metrics={
                "agentsExecuted": res.get("agentsExecuted"),
                "totalStepsExecuted": res.get("totalStepsExecuted"),
                "totalToolCalls": res.get("totalToolCalls"),
                "sourceReferenceCount": len(res.get("sourceReferences") or []),
                "retrievedSourceCount": len(res.get("sources") or []),
            },
            error=res.get("error"),
        ),
    )
    return AgentTeamRunResponse.model_validate(result)
