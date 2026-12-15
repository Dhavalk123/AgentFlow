from fastapi import APIRouter, Query
from ..ai_core.execution_history_service import (
    DEFAULT_EXECUTION_LIST_LIMIT,
    get_execution_detail,
    get_execution_stats,
    list_executions,
)
from ..auth.dependencies import CurrentUser
from ..schemas import (
    ErrorResponse,
    ExecutionDetailResponse,
    ExecutionListResponse,
    ExecutionStatsResponse,
)

router = APIRouter(tags=["Executions"])


@router.get(
    "",
    response_model=ExecutionListResponse,
    summary="List unified AI executions",
    description=(
        "Lists top-level AI executions across LLM generation, summarization, extraction, RAG, "
        "single agents, agent teams, and synchronous/persistent workflows sorted newest first."
    ),
    responses={
        400: {"model": ErrorResponse, "description": "Invalid pagination or filter parameters."},
        500: {"model": ErrorResponse, "description": "Database not configured or query error."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable."},
    },
)
@router.get("/", response_model=ExecutionListResponse, include_in_schema=False)
async def list_executions_route(
    current_user: CurrentUser,
    limit: int = Query(
        default=DEFAULT_EXECUTION_LIST_LIMIT,
        description="Maximum number of execution records to return (1 to 100, default 20).",
    ),
    offset: int = Query(
        default=0,
        description="Pagination offset (0 to 10,000, default 0).",
    ),
    executionType: str | None = Query(
        default=None,
        description="Optional filter by executionType (llm_generation, summarization, extraction, rag, agent, agent_team, workflow).",
    ),
    status: str | None = Query(
        default=None,
        description="Optional filter by status (queued, running, completed, failed, timed_out, cancelled, budget_exhausted).",
    ),
    knowledgeBaseId: str | None = Query(
        default=None,
        description="Optional filter by scoped knowledge base UUID.",
    ),
    fromDate: str | None = Query(
        default=None,
        description="Optional inclusive start date/timestamp in ISO-8601 format (e.g. 2026-12-10 or 2026-12-10T00:00:00Z).",
    ),
    toDate: str | None = Query(
        default=None,
        description="Optional inclusive end date/timestamp in ISO-8601 format.",
    ),
) -> ExecutionListResponse:
    result = await list_executions(
        user_id=current_user.id,
        limit=limit,
        offset=offset,
        execution_type=executionType,
        status=status,
        knowledge_base_id=knowledgeBaseId,
        from_date=fromDate,
        to_date=toDate,
    )
    return ExecutionListResponse.model_validate(result)


@router.get(
    "/stats",
    response_model=ExecutionStatsResponse,
    summary="Get aggregate execution statistics",
    description="Returns total, successful, failed, cancelled, in-progress counts, average duration, and breakdowns by type and status.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid filter parameters."},
        500: {"model": ErrorResponse, "description": "Database not configured or query error."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable."},
    },
)
async def get_execution_stats_route(
    current_user: CurrentUser,
    executionType: str | None = Query(
        default=None,
        description="Optional filter by executionType.",
    ),
    status: str | None = Query(
        default=None,
        description="Optional filter by status.",
    ),
    knowledgeBaseId: str | None = Query(
        default=None,
        description="Optional filter by knowledgeBaseId.",
    ),
    fromDate: str | None = Query(
        default=None,
        description="Optional inclusive ISO-8601 start date/timestamp.",
    ),
    toDate: str | None = Query(
        default=None,
        description="Optional inclusive ISO-8601 end date/timestamp.",
    ),
) -> ExecutionStatsResponse:
    result = await get_execution_stats(
        user_id=current_user.id,
        execution_type=executionType,
        status=status,
        knowledge_base_id=knowledgeBaseId,
        from_date=fromDate,
        to_date=toDate,
    )
    return ExecutionStatsResponse.model_validate(result)


@router.get(
    "/{execution_id}",
    response_model=ExecutionDetailResponse,
    summary="Get execution record details",
    description="Returns unified execution details including timestamps, safe input metadata, output preview, metrics, and workflowRunId.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid execution ID UUID."},
        404: {"model": ErrorResponse, "description": "Execution record not found."},
        500: {"model": ErrorResponse, "description": "Database error."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable."},
    },
)
async def get_execution_detail_route(
    execution_id: str,
    current_user: CurrentUser,
) -> ExecutionDetailResponse:
    result = await get_execution_detail(execution_id, user_id=current_user.id)
    return ExecutionDetailResponse.model_validate(result)
