from fastapi import APIRouter, Query, status
from ..ai_core.execution_history_service import (
    ExecutionOutcome,
    track_top_level_execution,
)
from ..auth.dependencies import AIRateLimitedUser, CurrentUser
from ..engine.templates import list_workflow_templates
from ..engine.validator import validate_workflow
from ..engine.workflow_run_manager import workflow_run_manager
from ..engine.workflow_run_service import (
    DEFAULT_RUN_LIST_LIMIT,
    build_safe_input_metadata,
    get_workflow_run,
    list_workflow_run_steps,
    list_workflow_runs,
)
from ..engine.workflow_service import run_workflow
from ..schemas import (
    ErrorResponse,
    WorkflowDefinitionSchema,
    WorkflowRunCancelResponse,
    WorkflowRunDetailResponse,
    WorkflowRunListResponse,
    WorkflowRunRequest,
    WorkflowRunResponse,
    WorkflowRunStepListResponse,
    WorkflowRunSubmitResponse,
    WorkflowTemplateListResponse,
    WorkflowValidateResponse,
)

router = APIRouter(tags=["Workflows"])


@router.get(
    "/templates",
    response_model=WorkflowTemplateListResponse,
    summary="List built-in workflow templates",
    description="Returns reusable starter workflow definitions ready for validation or execution.",
)
async def list_workflow_templates_route(
    _current_user: CurrentUser,
) -> WorkflowTemplateListResponse:
    templates = list_workflow_templates()
    return WorkflowTemplateListResponse.model_validate(
        {"templates": templates, "totalTemplates": len(templates)}
    )


@router.post(
    "/validate",
    response_model=WorkflowValidateResponse,
    summary="Validate a workflow definition",
    description="Validates workflow DAG structure, node configs, branching rules, registered tools, and data references.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid workflow definition, cycle, unknown tool, or bad reference."},
    },
)
async def validate_workflow_route(
    payload: WorkflowDefinitionSchema,
    _current_user: CurrentUser,
) -> WorkflowValidateResponse:
    result = validate_workflow(payload.model_dump(exclude_none=True))
    return WorkflowValidateResponse.model_validate(
        {
            "valid": result.valid,
            "name": result.definition.name,
            "entryNode": result.definition.entry_node,
            "knowledgeBaseId": result.definition.knowledge_base_id,
            "nodeCount": result.node_count,
            "edgeCount": result.edge_count,
            "reachableNodes": list(result.reachable_nodes),
            "warnings": list(result.warnings),
        }
    )


@router.post(
    "/run",
    response_model=WorkflowRunResponse,
    summary="Execute a deterministic AI workflow",
    description=(
        "Validates and executes a DAG workflow across input, tool, agent, condition, and output nodes "
        "within bounded limits, returning final output and per-node execution trace."
    ),
    responses={
        400: {"model": ErrorResponse, "description": "Invalid workflow definition or missing required inputs."},
        404: {"model": ErrorResponse, "description": "Scoped knowledge base not found."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable when verifying KB scope."},
    },
)
async def run_workflow_route(
    payload: WorkflowRunRequest,
    current_user: AIRateLimitedUser,
) -> WorkflowRunResponse:
    wf_dict = payload.workflow.model_dump(exclude_none=True)
    input_meta = {
        **build_safe_input_metadata(payload.inputs or {}),
        "workflowName": payload.workflow.name.strip(),
        "nodeCount": len(payload.workflow.nodes),
        "edgeCount": len(payload.workflow.edges),
        "persistent": False,
    }
    result = await track_top_level_execution(
        execution_type="workflow",
        operation_name=payload.workflow.name.strip() or "workflow",
        user_id=current_user.id,
        knowledge_base_id=payload.workflow.knowledgeBaseId,
        input_metadata=input_meta,
        operation=lambda: run_workflow(wf_dict, payload.inputs, user_id=current_user.id),
        outcome_extractor=lambda res: ExecutionOutcome(
            status=str(res.get("status") or "completed"),
            output_preview=res.get("finalOutput"),
            metrics={
                "executedNodes": res.get("executedNodes"),
                "sourceCount": len(res.get("sources") or []),
                "sourceReferenceCount": len(res.get("sourceReferences") or []),
                "persistent": False,
            },
            error=res.get("error"),
        ),
    )
    return WorkflowRunResponse.model_validate(result)


@router.post(
    "/runs",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=WorkflowRunSubmitResponse,
    summary="Submit a persistent background workflow run",
    description=(
        "Validates the workflow definition, required inputs, and optional KB scope, "
        "persists a queued run record, and schedules bounded background execution."
    ),
    responses={
        400: {"model": ErrorResponse, "description": "Invalid workflow definition or missing required inputs."},
        404: {"model": ErrorResponse, "description": "Scoped knowledge base not found."},
        429: {"model": ErrorResponse, "description": "Pending workflow execution queue is full."},
        500: {"model": ErrorResponse, "description": "Database not configured or persistence error."},
        503: {"model": ErrorResponse, "description": "Database or execution manager unavailable."},
    },
)
async def submit_workflow_run_route(
    payload: WorkflowRunRequest,
    current_user: AIRateLimitedUser,
) -> WorkflowRunSubmitResponse:
    result = await workflow_run_manager.submit_run(
        payload.workflow.model_dump(exclude_none=True),
        payload.inputs,
        user_id=current_user.id,
    )
    return WorkflowRunSubmitResponse.model_validate(result)


@router.get(
    "/runs",
    response_model=WorkflowRunListResponse,
    summary="List persistent workflow runs",
    description="Returns newest-first lightweight workflow run summaries with pagination and optional status filter.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid pagination or status filter."},
        500: {"model": ErrorResponse, "description": "Database not configured or error."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable."},
    },
)
async def list_workflow_runs_route(
    current_user: CurrentUser,
    limit: int = Query(
        default=DEFAULT_RUN_LIST_LIMIT,
        description="Maximum number of runs to return (1 to 100, default 20).",
    ),
    offset: int = Query(
        default=0,
        description="Pagination offset (0 to 10,000, default 0).",
    ),
    status_filter: str | None = Query(
        default=None,
        alias="status",
        description="Optional run status filter (queued, running, completed, failed, timed_out, cancelled).",
    ),
) -> WorkflowRunListResponse:
    result = await list_workflow_runs(
        user_id=current_user.id,
        limit=limit,
        offset=offset,
        status=status_filter,
    )
    return WorkflowRunListResponse.model_validate(result)


@router.get(
    "/runs/{run_id}",
    response_model=WorkflowRunDetailResponse,
    summary="Get persistent workflow run details",
    description="Returns current status, timestamps, progress counters, final output, citations, and safe error info.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid run ID UUID."},
        404: {"model": ErrorResponse, "description": "Workflow run not found."},
        500: {"model": ErrorResponse, "description": "Database error."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable."},
    },
)
async def get_workflow_run_route(
    run_id: str,
    current_user: CurrentUser,
) -> WorkflowRunDetailResponse:
    result = await get_workflow_run(run_id, user_id=current_user.id)
    return WorkflowRunDetailResponse.model_validate(result)


@router.get(
    "/runs/{run_id}/steps",
    response_model=WorkflowRunStepListResponse,
    summary="List persistent steps for a workflow run",
    description="Returns persisted per-node execution steps ordered by execution sequence.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid run ID UUID."},
        404: {"model": ErrorResponse, "description": "Workflow run not found."},
        500: {"model": ErrorResponse, "description": "Database error."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable."},
    },
)
async def list_workflow_run_steps_route(
    run_id: str,
    current_user: CurrentUser,
) -> WorkflowRunStepListResponse:
    result = await list_workflow_run_steps(run_id, user_id=current_user.id)
    return WorkflowRunStepListResponse.model_validate(result)


@router.post(
    "/runs/{run_id}/cancel",
    response_model=WorkflowRunCancelResponse,
    summary="Cancel a queued or running workflow run",
    description=(
        "Cancels queued runs immediately or requests cooperative cancellation for running executions. "
        "Terminal states are immutable."
    ),
    responses={
        400: {"model": ErrorResponse, "description": "Invalid run ID UUID."},
        404: {"model": ErrorResponse, "description": "Workflow run not found."},
        500: {"model": ErrorResponse, "description": "Database error."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable."},
    },
)
async def cancel_workflow_run_route(
    run_id: str,
    current_user: CurrentUser,
) -> WorkflowRunCancelResponse:
    result = await workflow_run_manager.cancel_run(run_id, user_id=current_user.id)
    return WorkflowRunCancelResponse.model_validate(result)
