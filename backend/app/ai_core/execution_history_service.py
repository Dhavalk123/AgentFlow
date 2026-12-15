import asyncio
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import datetime, time as dt_time, timezone
import json
import logging
import re
import time
from typing import Any, Awaitable, Callable, TypeVar
import uuid
from psycopg_pool import AsyncConnectionPool
from ..config.env import get_settings
from ..db.pool import get_db_connection
from .agent_service import _SENSITIVE_KEY_PATTERN, _clean_text_preview
from .errors import ExecutionHistoryServiceError, ServiceError

logger = logging.getLogger(__name__)

T = TypeVar("T")

EXECUTION_TYPES: tuple[str, ...] = (
    "llm_generation",
    "summarization",
    "extraction",
    "rag",
    "agent",
    "agent_team",
    "workflow",
)
EXECUTION_STATUSES: tuple[str, ...] = (
    "queued",
    "running",
    "completed",
    "failed",
    "timed_out",
    "cancelled",
    "budget_exhausted",
)

DEFAULT_EXECUTION_LIST_LIMIT = 20
MAX_EXECUTION_LIST_LIMIT = 100
MAX_EXECUTION_LIST_OFFSET = 10_000
MAX_OUTPUT_PREVIEW_CHARS = 400
MAX_INPUT_PREVIEW_CHARS = 120

_SECRET_LEAK_RE = re.compile(
    r"(postgresql://\S+|postgres://\S+|AIza[0-9A-Za-z_-]+|Bearer\s+[A-Za-z0-9._-]+)",
    re.IGNORECASE,
)
_TIMEOUT_ERROR_CODES = frozenset(
    {
        "PROVIDER_TIMEOUT",
        "AGENT_TIMEOUT",
        "TEAM_TIMEOUT",
        "WORKFLOW_TIMEOUT",
        "EXECUTION_TIMEOUT",
    }
)

# Prevents nested internal AI/tool calls from creating duplicate execution records.
_active_execution_token: ContextVar[str | None] = ContextVar(
    "agentflow_active_execution_token", default=None
)


@dataclass(frozen=True)
class ExecutionOutcome:
    """Normalized terminal metadata extracted from a completed top-level operation result."""

    status: str = "completed"
    model: str | None = None
    output_preview: str | None = None
    metrics: dict[str, Any] = field(default_factory=dict)
    error: dict[str, str] | None = None


def _redact_secret_text(text: str) -> str:
    return _SECRET_LEAK_RE.sub("[REDACTED]", text)


def sanitize_history_value(value: Any, depth: int = 0) -> Any:
    """Recursively redacts sensitive keys and credential patterns for persisted metadata."""
    if depth >= 8:
        return "[nested]"
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        return _redact_secret_text(value)
    if isinstance(value, list):
        return [sanitize_history_value(item, depth + 1) for item in value[:50]]
    if isinstance(value, dict):
        sanitized: dict[str, Any] = {}
        for idx, (raw_key, raw_val) in enumerate(value.items()):
            if idx >= 40:
                sanitized["_truncatedKeys"] = len(value) - 40
                break
            key = str(raw_key)
            if _SENSITIVE_KEY_PATTERN.search(key):
                sanitized[key] = "[REDACTED]"
            else:
                sanitized[key] = sanitize_history_value(raw_val, depth + 1)
        return sanitized
    return _redact_secret_text(str(value))


def build_safe_output_preview(raw_output: Any) -> str | None:
    """Builds a bounded, secret-redacted output preview string."""
    if raw_output is None:
        return None
    if isinstance(raw_output, str):
        text = raw_output
    else:
        sanitized = sanitize_history_value(raw_output)
        text = json.dumps(sanitized, ensure_ascii=False, default=str)
    redacted = _redact_secret_text(text)
    cleaned = _clean_text_preview(redacted, MAX_OUTPUT_PREVIEW_CHARS)
    return cleaned or None


def build_safe_prompt_preview(raw_text: str | None) -> str | None:
    if not raw_text:
        return None
    redacted = _redact_secret_text(raw_text)
    return _clean_text_preview(redacted, MAX_INPUT_PREVIEW_CHARS)


def try_parse_uuid(raw_id: Any) -> str | None:
    if not isinstance(raw_id, str) or not raw_id.strip():
        return None
    try:
        return str(uuid.UUID(raw_id.strip()))
    except ValueError:
        return None


def validate_execution_uuid(raw_id: Any) -> str:
    parsed = try_parse_uuid(raw_id)
    if parsed is None:
        raise ExecutionHistoryServiceError(
            'Parameter "execution_id" must be a valid UUID.',
            400,
            "INVALID_EXECUTION_ID",
        )
    return parsed


def _parse_iso_datetime(raw_value: str, *, end_of_day_if_date: bool) -> datetime:
    trimmed = raw_value.strip()
    if not trimmed:
        raise ExecutionHistoryServiceError(
            "Date filter cannot be empty.",
            400,
            "INVALID_EXECUTION_FILTER",
        )
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", trimmed):
            parsed_date = datetime.fromisoformat(trimmed).date()
            boundary = dt_time.max if end_of_day_if_date else dt_time.min
            return datetime.combine(parsed_date, boundary, tzinfo=timezone.utc)
        normalized = trimmed[:-1] + "+00:00" if trimmed.endswith("Z") else trimmed
        parsed_dt = datetime.fromisoformat(normalized)
        if parsed_dt.tzinfo is None:
            return parsed_dt.replace(tzinfo=timezone.utc)
        return parsed_dt.astimezone(timezone.utc)
    except ValueError as exc:
        raise ExecutionHistoryServiceError(
            f'Invalid ISO-8601 date/datetime filter "{raw_value}".',
            400,
            "INVALID_EXECUTION_FILTER",
        ) from exc


def validate_execution_filters(
    *,
    limit: Any = DEFAULT_EXECUTION_LIST_LIMIT,
    offset: Any = 0,
    execution_type: Any = None,
    status: Any = None,
    knowledge_base_id: Any = None,
    from_date: Any = None,
    to_date: Any = None,
) -> dict[str, Any]:
    if (
        isinstance(limit, bool)
        or not isinstance(limit, int)
        or limit <= 0
        or limit > MAX_EXECUTION_LIST_LIMIT
    ):
        raise ExecutionHistoryServiceError(
            f'Query parameter "limit" must be an integer between 1 and {MAX_EXECUTION_LIST_LIMIT}.',
            400,
            "INVALID_EXECUTION_FILTER",
        )
    if (
        isinstance(offset, bool)
        or not isinstance(offset, int)
        or offset < 0
        or offset > MAX_EXECUTION_LIST_OFFSET
    ):
        raise ExecutionHistoryServiceError(
            f'Query parameter "offset" must be an integer between 0 and {MAX_EXECUTION_LIST_OFFSET}.',
            400,
            "INVALID_EXECUTION_FILTER",
        )

    valid_type: str | None = None
    if execution_type is not None and execution_type != "":
        if not isinstance(execution_type, str) or execution_type.strip() not in EXECUTION_TYPES:
            raise ExecutionHistoryServiceError(
                f'Invalid executionType "{execution_type}". Allowed values: {", ".join(EXECUTION_TYPES)}.',
                400,
                "INVALID_EXECUTION_FILTER",
            )
        valid_type = execution_type.strip()

    valid_status: str | None = None
    if status is not None and status != "":
        if not isinstance(status, str) or status.strip() not in EXECUTION_STATUSES:
            raise ExecutionHistoryServiceError(
                f'Invalid status "{status}". Allowed values: {", ".join(EXECUTION_STATUSES)}.',
                400,
                "INVALID_EXECUTION_FILTER",
            )
        valid_status = status.strip()

    valid_kb: str | None = None
    if knowledge_base_id is not None and knowledge_base_id != "":
        valid_kb = try_parse_uuid(knowledge_base_id)
        if valid_kb is None:
            raise ExecutionHistoryServiceError(
                'Query parameter "knowledgeBaseId" must be a valid UUID.',
                400,
                "INVALID_EXECUTION_FILTER",
            )

    from_dt: datetime | None = None
    if from_date is not None and from_date != "":
        if not isinstance(from_date, str):
            raise ExecutionHistoryServiceError(
                'Query parameter "fromDate" must be an ISO-8601 string.',
                400,
                "INVALID_EXECUTION_FILTER",
            )
        from_dt = _parse_iso_datetime(from_date, end_of_day_if_date=False)

    to_dt: datetime | None = None
    if to_date is not None and to_date != "":
        if not isinstance(to_date, str):
            raise ExecutionHistoryServiceError(
                'Query parameter "toDate" must be an ISO-8601 string.',
                400,
                "INVALID_EXECUTION_FILTER",
            )
        to_dt = _parse_iso_datetime(to_date, end_of_day_if_date=True)

    if from_dt is not None and to_dt is not None and from_dt > to_dt:
        raise ExecutionHistoryServiceError(
            '"fromDate" cannot be later than "toDate".',
            400,
            "INVALID_EXECUTION_FILTER",
        )

    return {
        "limit": limit,
        "offset": offset,
        "execution_type": valid_type,
        "status": valid_status,
        "knowledge_base_id": valid_kb,
        "from_dt": from_dt,
        "to_dt": to_dt,
    }


def _to_iso(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        utc_dt = (
            value.astimezone(timezone.utc)
            if value.tzinfo
            else value.replace(tzinfo=timezone.utc)
        )
        return utc_dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return str(value)


def _normalize_status(raw_status: str) -> str:
    if raw_status in ("max_steps_reached", "max_tool_calls_reached"):
        return "budget_exhausted"
    if raw_status in EXECUTION_STATUSES:
        return raw_status
    return "failed"


def _serialize_execution_summary(row: dict[str, Any]) -> dict[str, Any]:
    raw_preview = row.get("output_preview")
    safe_preview = (
        build_safe_output_preview(raw_preview) if raw_preview is not None else None
    )
    return {
        "id": str(row["id"]),
        "executionType": row["execution_type"],
        "operationName": row["operation_name"],
        "status": row["status"],
        "model": row.get("model"),
        "knowledgeBaseId": (
            str(row["knowledge_base_id"])
            if row.get("knowledge_base_id") is not None
            else None
        ),
        "workflowRunId": (
            str(row["workflow_run_id"])
            if row.get("workflow_run_id") is not None
            else None
        ),
        "durationMs": row.get("duration_ms"),
        "outputPreview": safe_preview,
        "metrics": row.get("metrics") or {},
        "error": row.get("error"),
        "createdAt": _to_iso(row["created_at"]),
        "startedAt": _to_iso(row.get("started_at")),
        "completedAt": _to_iso(row.get("completed_at")),
    }


def _serialize_execution_detail(row: dict[str, Any]) -> dict[str, Any]:
    return {
        **_serialize_execution_summary(row),
        "inputMetadata": sanitize_history_value(row.get("input_metadata") or {}),
    }


def _validate_owner_user_id(user_id: Any) -> str:
    if not isinstance(user_id, str) or not user_id.strip():
        raise ExecutionHistoryServiceError(
            "Authenticated user ownership is required.",
            401,
            "AUTHENTICATION_REQUIRED",
        )
    return validate_execution_uuid(user_id)


_UNIFIED_EXECUTIONS_CTE = """
WITH unified_executions AS (
    SELECT
        er.id,
        er.user_id,
        er.execution_type,
        er.operation_name,
        er.status,
        er.model,
        er.knowledge_base_id,
        er.workflow_run_id,
        er.input_metadata,
        er.output_preview,
        er.metrics,
        er.error,
        er.duration_ms,
        er.created_at,
        er.started_at,
        er.completed_at
    FROM execution_records er
    UNION ALL
    SELECT
        wr.id,
        wr.user_id,
        'workflow'::varchar(32) AS execution_type,
        wr.workflow_name::varchar(160) AS operation_name,
        wr.status::varchar(24) AS status,
        NULL::varchar(120) AS model,
        wr.knowledge_base_id,
        wr.id AS workflow_run_id,
        wr.input_metadata,
        CASE
            WHEN wr.final_output IS NULL THEN NULL
            ELSE LEFT(wr.final_output::text, 400)
        END AS output_preview,
        jsonb_build_object(
            'executedNodes', wr.executed_nodes,
            'queueWaitMs', wr.queue_wait_ms,
            'sourceCount', COALESCE(jsonb_array_length(wr.sources), 0),
            'sourceReferenceCount', COALESCE(jsonb_array_length(wr.source_references), 0),
            'currentNodeId', wr.current_node_id,
            'persistent', true
        ) AS metrics,
        wr.error,
        wr.duration_ms,
        wr.created_at,
        wr.started_at,
        wr.completed_at
    FROM workflow_runs wr
)
"""


def _build_where_clause(
    filters: dict[str, Any], *, user_id: str
) -> tuple[str, tuple[Any, ...]]:
    owner_uuid = _validate_owner_user_id(user_id)
    clauses: list[str] = ["user_id = %s"]
    params: list[Any] = [owner_uuid]

    if filters.get("execution_type") is not None:
        clauses.append("execution_type = %s")
        params.append(filters["execution_type"])
    if filters.get("status") is not None:
        clauses.append("status = %s")
        params.append(filters["status"])
    if filters.get("knowledge_base_id") is not None:
        clauses.append("knowledge_base_id = %s")
        params.append(filters["knowledge_base_id"])
    if filters.get("from_dt") is not None:
        clauses.append("created_at >= %s")
        params.append(filters["from_dt"])
    if filters.get("to_dt") is not None:
        clauses.append("created_at <= %s")
        params.append(filters["to_dt"])

    where_sql = f"WHERE {' AND '.join(clauses)}"
    return where_sql, tuple(params)


async def create_execution_record(
    *,
    execution_type: str,
    operation_name: str,
    input_metadata: dict[str, Any],
    user_id: str | None = None,
    knowledge_base_id: str | None = None,
    workflow_run_id: str | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> str:
    """Inserts an execution_records row in 'running' status and returns its UUID."""
    safe_input = sanitize_history_value(input_metadata)
    safe_op = _clean_text_preview(_redact_secret_text(operation_name), 160) or execution_type

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            row = await (
                await conn.execute(
                    """
                    INSERT INTO execution_records (
                        user_id,
                        execution_type,
                        operation_name,
                        status,
                        knowledge_base_id,
                        workflow_run_id,
                        input_metadata,
                        started_at
                    )
                    VALUES (%s, %s, %s, 'running', %s, %s, %s::jsonb, NOW())
                    RETURNING id;
                    """,
                    (
                        try_parse_uuid(user_id),
                        execution_type,
                        safe_op,
                        try_parse_uuid(knowledge_base_id),
                        try_parse_uuid(workflow_run_id),
                        json.dumps(safe_input, ensure_ascii=False, default=str),
                    ),
                )
            ).fetchone()

    return str(row["id"])


async def recover_interrupted_executions(
    *,
    error_code: str = "SERVER_RESTARTED",
    error_message: str = "Execution was interrupted by a server restart before completion.",
    db_pool: AsyncConnectionPool | None = None,
) -> list[str]:
    """Marks any leftover queued/running execution_records rows as failed on startup."""
    error_json = json.dumps({"code": error_code, "message": error_message})
    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            rows = await (
                await conn.execute(
                    """
                    UPDATE execution_records
                    SET status = 'failed',
                        error = %s::jsonb,
                        completed_at = NOW(),
                        updated_at = NOW()
                    WHERE status IN ('queued', 'running')
                    RETURNING id;
                    """,
                    (error_json,),
                )
            ).fetchall()
    return [str(row["id"]) for row in rows]


async def finalize_execution_record(
    execution_id: str,
    *,
    status: str,
    model: str | None = None,
    output_preview: str | None = None,
    metrics: dict[str, Any] | None = None,
    error: dict[str, str] | None = None,
    duration_ms: int = 0,
    db_pool: AsyncConnectionPool | None = None,
) -> None:
    """Updates an execution_records row with terminal status, metrics, and safe previews."""
    norm_status = _normalize_status(status)
    safe_preview = build_safe_output_preview(output_preview) if output_preview else None
    safe_metrics = sanitize_history_value(metrics or {})
    safe_error = sanitize_history_value(error) if error is not None else None

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            await conn.execute(
                """
                UPDATE execution_records
                SET status = %s,
                    model = COALESCE(%s, model),
                    output_preview = %s,
                    metrics = %s::jsonb,
                    error = %s::jsonb,
                    duration_ms = %s,
                    completed_at = NOW(),
                    updated_at = NOW()
                WHERE id = %s AND status IN ('queued', 'running');
                """,
                (
                    norm_status,
                    model,
                    safe_preview,
                    json.dumps(safe_metrics, ensure_ascii=False, default=str),
                    json.dumps(safe_error, ensure_ascii=False, default=str)
                    if safe_error is not None
                    else None,
                    max(0, int(duration_ms)),
                    execution_id,
                ),
            )


async def list_executions(
    *,
    user_id: str,
    limit: int = DEFAULT_EXECUTION_LIST_LIMIT,
    offset: int = 0,
    execution_type: str | None = None,
    status: str | None = None,
    knowledge_base_id: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Queries unified execution history scoped strictly to the owning user."""
    owner_uuid = _validate_owner_user_id(user_id)
    filters = validate_execution_filters(
        limit=limit,
        offset=offset,
        execution_type=execution_type,
        status=status,
        knowledge_base_id=knowledge_base_id,
        from_date=from_date,
        to_date=to_date,
    )
    where_sql, params = _build_where_clause(filters, user_id=owner_uuid)

    async with get_db_connection(db_pool) as conn:
        count_row = await (
            await conn.execute(
                f"{_UNIFIED_EXECUTIONS_CTE} SELECT COUNT(*) AS total FROM unified_executions {where_sql};",
                params,
            )
        ).fetchone()
        rows = await (
            await conn.execute(
                f"""
                {_UNIFIED_EXECUTIONS_CTE}
                SELECT
                    id,
                    execution_type,
                    operation_name,
                    status,
                    model,
                    knowledge_base_id,
                    workflow_run_id,
                    output_preview,
                    metrics,
                    error,
                    duration_ms,
                    created_at,
                    started_at,
                    completed_at
                FROM unified_executions
                {where_sql}
                ORDER BY created_at DESC, id DESC
                LIMIT %s OFFSET %s;
                """,
                (*params, filters["limit"], filters["offset"]),
            )
        ).fetchall()

    total = int(count_row["total"]) if count_row is not None else 0
    return {
        "executions": [_serialize_execution_summary(row) for row in rows],
        "total": total,
        "limit": filters["limit"],
        "offset": filters["offset"],
    }


async def get_execution_detail(
    execution_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Fetches a single user-owned execution record by ID."""
    owner_uuid = _validate_owner_user_id(user_id)
    exec_uuid = validate_execution_uuid(execution_id)

    async with get_db_connection(db_pool) as conn:
        row = await (
            await conn.execute(
                f"""
                {_UNIFIED_EXECUTIONS_CTE}
                SELECT
                    id,
                    execution_type,
                    operation_name,
                    status,
                    model,
                    knowledge_base_id,
                    workflow_run_id,
                    input_metadata,
                    output_preview,
                    metrics,
                    error,
                    duration_ms,
                    created_at,
                    started_at,
                    completed_at
                FROM unified_executions
                WHERE id = %s AND user_id = %s
                LIMIT 1;
                """,
                (exec_uuid, owner_uuid),
            )
        ).fetchone()

    if row is None:
        raise ExecutionHistoryServiceError(
            f'Execution record "{exec_uuid}" not found.',
            404,
            "EXECUTION_NOT_FOUND",
        )
    return _serialize_execution_detail(row)


async def get_execution_stats(
    *,
    user_id: str,
    execution_type: str | None = None,
    status: str | None = None,
    knowledge_base_id: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Computes aggregate unified execution counts and average duration scoped to owner user_id."""
    owner_uuid = _validate_owner_user_id(user_id)
    filters = validate_execution_filters(
        limit=DEFAULT_EXECUTION_LIST_LIMIT,
        offset=0,
        execution_type=execution_type,
        status=status,
        knowledge_base_id=knowledge_base_id,
        from_date=from_date,
        to_date=to_date,
    )
    where_sql, params = _build_where_clause(filters, user_id=owner_uuid)

    async with get_db_connection(db_pool) as conn:
        agg_row = await (
            await conn.execute(
                f"""
                {_UNIFIED_EXECUTIONS_CTE}
                SELECT
                    COUNT(*) AS total_executions,
                    COUNT(*) FILTER (WHERE status = 'completed') AS successful_executions,
                    COUNT(*) FILTER (WHERE status IN ('failed', 'timed_out', 'budget_exhausted')) AS failed_executions,
                    COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled_executions,
                    COUNT(*) FILTER (WHERE status IN ('queued', 'running')) AS in_progress_executions,
                    AVG(duration_ms) FILTER (WHERE duration_ms IS NOT NULL) AS average_duration_ms
                FROM unified_executions
                {where_sql};
                """,
                params,
            )
        ).fetchone()

        type_rows = await (
            await conn.execute(
                f"""
                {_UNIFIED_EXECUTIONS_CTE}
                SELECT execution_type, COUNT(*) AS cnt
                FROM unified_executions
                {where_sql}
                GROUP BY execution_type;
                """,
                params,
            )
        ).fetchall()

        status_rows = await (
            await conn.execute(
                f"""
                {_UNIFIED_EXECUTIONS_CTE}
                SELECT status, COUNT(*) AS cnt
                FROM unified_executions
                {where_sql}
                GROUP BY status;
                """,
                params,
            )
        ).fetchall()

    counts_by_type = {row["execution_type"]: int(row["cnt"]) for row in type_rows}
    counts_by_status = {row["status"]: int(row["cnt"]) for row in status_rows}
    raw_avg = agg_row["average_duration_ms"] if agg_row is not None else None

    return {
        "totalExecutions": int(agg_row["total_executions"]) if agg_row else 0,
        "successfulExecutions": int(agg_row["successful_executions"]) if agg_row else 0,
        "failedExecutions": int(agg_row["failed_executions"]) if agg_row else 0,
        "cancelledExecutions": int(agg_row["cancelled_executions"]) if agg_row else 0,
        "inProgressExecutions": int(agg_row["in_progress_executions"]) if agg_row else 0,
        "averageDurationMs": round(float(raw_avg), 2) if raw_avg is not None else None,
        "countsByType": counts_by_type,
        "countsByStatus": counts_by_status,
    }


def _extract_error_metrics(exc: ServiceError) -> dict[str, Any]:
    partial = getattr(exc, "partial_execution", None)
    if not isinstance(partial, dict):
        return {}
    metrics: dict[str, Any] = {}
    for key in ("stepsExecuted", "totalToolCalls"):
        if key in partial:
            metrics[key] = partial[key]
    sources = partial.get("sources")
    if isinstance(sources, list):
        metrics["retrievedSourceCount"] = len(sources)
    return metrics


async def track_top_level_execution(
    *,
    execution_type: str,
    operation_name: str,
    input_metadata: dict[str, Any],
    operation: Callable[[], Awaitable[T]],
    outcome_extractor: Callable[[T], ExecutionOutcome],
    user_id: str | None = None,
    knowledge_base_id: str | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> T:
    """Tracks one top-level AI operation safely without failing operations on DB errors or duplicating nested calls."""
    if _active_execution_token.get() is not None:
        return await operation()

    should_persist = (db_pool is not None) or bool(get_settings().database_url)
    exec_id: str | None = None
    token = _active_execution_token.set("pending")
    started_at = time.monotonic()

    try:
        if should_persist:
            try:
                exec_id = await create_execution_record(
                    execution_type=execution_type,
                    operation_name=operation_name,
                    input_metadata=input_metadata,
                    user_id=user_id,
                    knowledge_base_id=knowledge_base_id,
                    db_pool=db_pool,
                )
                _active_execution_token.set(exec_id)
            except Exception as exc:
                logger.warning(
                    "[ExecutionHistory] Failed to create %s record (%s)",
                    execution_type,
                    type(exc).__name__,
                )
                exec_id = None

        result = await operation()
        duration_ms = max(0, int((time.monotonic() - started_at) * 1000))

        if exec_id is not None:
            try:
                try:
                    outcome = outcome_extractor(result)
                except Exception as extract_exc:
                    logger.warning(
                        "[ExecutionHistory] Outcome extractor failed for %s (%s)",
                        execution_type,
                        type(extract_exc).__name__,
                    )
                    outcome = ExecutionOutcome(status="completed")
                await finalize_execution_record(
                    exec_id,
                    status=outcome.status,
                    model=outcome.model,
                    output_preview=outcome.output_preview,
                    metrics=outcome.metrics,
                    error=outcome.error,
                    duration_ms=duration_ms,
                    db_pool=db_pool,
                )
            except Exception as exc:
                logger.warning(
                    "[ExecutionHistory] Failed to finalize %s record %s (%s)",
                    execution_type,
                    exec_id,
                    type(exc).__name__,
                )

        return result
    except asyncio.CancelledError:
        duration_ms = max(0, int((time.monotonic() - started_at) * 1000))
        if exec_id is not None:
            try:
                await asyncio.wait_for(
                    finalize_execution_record(
                        exec_id,
                        status="cancelled",
                        error={
                            "code": "EXECUTION_CANCELLED",
                            "message": "Execution was cancelled before completion.",
                        },
                        duration_ms=duration_ms,
                        db_pool=db_pool,
                    ),
                    timeout=1.0,
                )
            except BaseException:
                pass
        raise
    except TimeoutError:
        duration_ms = max(0, int((time.monotonic() - started_at) * 1000))
        if exec_id is not None:
            try:
                await finalize_execution_record(
                    exec_id,
                    status="timed_out",
                    error={
                        "code": "EXECUTION_TIMEOUT",
                        "message": "Execution exceeded its timeout limit.",
                    },
                    duration_ms=duration_ms,
                    db_pool=db_pool,
                )
            except Exception as db_exc:
                logger.warning(
                    "[ExecutionHistory] Failed to record timeout for %s (%s)",
                    exec_id,
                    type(db_exc).__name__,
                )
        raise
    except ServiceError as exc:
        duration_ms = max(0, int((time.monotonic() - started_at) * 1000))
        if exec_id is not None:
            try:
                err_status = (
                    "timed_out"
                    if (exc.status_code == 504 or exc.code in _TIMEOUT_ERROR_CODES)
                    else "failed"
                )
                partial = getattr(exc, "partial_execution", None)
                partial_model = (
                    partial.get("model") if isinstance(partial, dict) else None
                )
                await finalize_execution_record(
                    exec_id,
                    status=err_status,
                    model=partial_model,
                    metrics=_extract_error_metrics(exc),
                    error={
                        "code": exc.code,
                        "message": _redact_secret_text(exc.message),
                    },
                    duration_ms=duration_ms,
                    db_pool=db_pool,
                )
            except Exception as db_exc:
                logger.warning(
                    "[ExecutionHistory] Failed to record ServiceError for %s (%s)",
                    exec_id,
                    type(db_exc).__name__,
                )
        raise
    except Exception:
        duration_ms = max(0, int((time.monotonic() - started_at) * 1000))
        if exec_id is not None:
            try:
                await finalize_execution_record(
                    exec_id,
                    status="failed",
                    error={
                        "code": "INTERNAL_ERROR",
                        "message": "An unexpected server error occurred.",
                    },
                    duration_ms=duration_ms,
                    db_pool=db_pool,
                )
            except Exception:
                pass
        raise
    finally:
        _active_execution_token.reset(token)
