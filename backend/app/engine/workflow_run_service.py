from datetime import datetime, timezone
import json
import re
from typing import Any
import uuid
from psycopg_pool import AsyncConnectionPool
from ..ai_core.agent_service import (
    _SENSITIVE_KEY_PATTERN,
    _clean_text_preview,
    _sanitize_trace_value,
)
from ..ai_core.errors import WorkflowServiceError
from ..db.pool import get_db_connection
from .models import MAX_WORKFLOW_TRACE_PREVIEW_CHARS, WorkflowNodeType

WORKFLOW_RUN_STATUSES: tuple[str, ...] = (
    "queued",
    "running",
    "completed",
    "failed",
    "timed_out",
    "cancelled",
)
TERMINAL_WORKFLOW_RUN_STATUSES: frozenset[str] = frozenset(
    {"completed", "failed", "timed_out", "cancelled"}
)

DEFAULT_RUN_LIST_LIMIT = 20
MAX_RUN_LIST_LIMIT = 100
MAX_RUN_LIST_OFFSET = 10_000
MAX_INPUT_PREVIEW_CHARS = 120
MAX_INPUT_PREVIEW_KEYS = 20

_SECRET_LEAK_RE = re.compile(
    r"(postgresql://\S+|postgres://\S+|AIza[0-9A-Za-z_-]+)", re.IGNORECASE
)


def _redact_secret_text(text: str) -> str:
    return _SECRET_LEAK_RE.sub("[REDACTED]", text)


def sanitize_persisted_payload(value: Any, depth: int = 0) -> Any:
    """Recursively redacts secret keys and credential patterns without breaking JSON structure."""
    if depth >= 10:
        return "[nested]"
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        return _redact_secret_text(value)
    if isinstance(value, list):
        return [sanitize_persisted_payload(item, depth + 1) for item in value]
    if isinstance(value, dict):
        sanitized: dict[str, Any] = {}
        for raw_key, raw_val in value.items():
            key = str(raw_key)
            if _SENSITIVE_KEY_PATTERN.search(key):
                sanitized[key] = "[REDACTED]"
            else:
                sanitized[key] = sanitize_persisted_payload(raw_val, depth + 1)
        return sanitized
    return _redact_secret_text(str(value))


def sanitize_agent_metadata(meta: dict[str, Any] | None) -> dict[str, Any] | None:
    """Sanitizes and bounds nested agent execution metadata prior to database storage."""
    if meta is None or not isinstance(meta, dict):
        return None
    sanitized_trace: list[dict[str, Any]] = []
    for step in (meta.get("trace") or [])[:50]:
        if not isinstance(step, dict):
            continue
        raw_summary = step.get("resultSummary")
        safe_summary = (
            _redact_secret_text(
                _clean_text_preview(str(raw_summary), MAX_WORKFLOW_TRACE_PREVIEW_CHARS)
            )
            if raw_summary is not None
            else None
        )
        raw_err = step.get("error")
        safe_err = (
            {
                "code": str(raw_err.get("code", "ERROR")),
                "message": _redact_secret_text(
                    _clean_text_preview(
                        str(raw_err.get("message", "")), MAX_WORKFLOW_TRACE_PREVIEW_CHARS
                    )
                ),
            }
            if isinstance(raw_err, dict)
            else None
        )
        safe_args = sanitize_persisted_payload(_sanitize_trace_value(step.get("arguments") or {}))
        sanitized_trace.append(
            {
                "step": int(step.get("step", 0)),
                "iteration": int(step.get("iteration", 0)),
                "toolName": str(step.get("toolName", "")),
                "arguments": safe_args if isinstance(safe_args, dict) else {},
                "status": str(step.get("status", "completed")),
                "resultSummary": safe_summary,
                "durationMs": int(step.get("durationMs", 0)),
                "error": safe_err,
            }
        )

    return {
        "status": meta.get("status"),
        "model": meta.get("model"),
        "stepsExecuted": meta.get("stepsExecuted"),
        "totalToolCalls": meta.get("totalToolCalls"),
        "sourceReferences": list(meta.get("sourceReferences") or []),
        "trace": sanitized_trace,
    }


def _bound_summary_text(summary: Any) -> str | None:
    if summary is None:
        return None
    return _redact_secret_text(
        _clean_text_preview(str(summary), MAX_WORKFLOW_TRACE_PREVIEW_CHARS)
    )


def build_safe_input_metadata(inputs: dict[str, Any]) -> dict[str, Any]:
    """Builds compact, redacted metadata for workflow inputs without persisting full documents."""
    sorted_keys = sorted(inputs.keys())
    try:
        total_chars = len(json.dumps(inputs, ensure_ascii=False, default=str))
    except TypeError:
        total_chars = 0

    previews: dict[str, Any] = {}
    for key in sorted_keys[:MAX_INPUT_PREVIEW_KEYS]:
        if _SENSITIVE_KEY_PATTERN.search(key):
            previews[key] = "[REDACTED]"
            continue
        val = inputs[key]
        if val is None or isinstance(val, (bool, int, float)):
            previews[key] = val
        elif isinstance(val, str):
            previews[key] = _redact_secret_text(
                _clean_text_preview(val, MAX_INPUT_PREVIEW_CHARS)
            )
        elif isinstance(val, list):
            previews[key] = f"<list len={len(val)}>"
        elif isinstance(val, dict):
            previews[key] = f"<object keys={len(val)}>"
        else:
            previews[key] = _redact_secret_text(
                _clean_text_preview(str(val), MAX_INPUT_PREVIEW_CHARS)
            )

    meta: dict[str, Any] = {
        "keyCount": len(inputs),
        "keys": sorted_keys[:MAX_INPUT_PREVIEW_KEYS],
        "totalCharacters": total_chars,
        "fieldPreviews": previews,
    }
    if len(sorted_keys) > MAX_INPUT_PREVIEW_KEYS:
        meta["truncatedKeys"] = len(sorted_keys) - MAX_INPUT_PREVIEW_KEYS
    return meta


def validate_run_uuid(raw_id: Any, label: str = "runId") -> str:
    if not isinstance(raw_id, str) or not raw_id.strip():
        raise WorkflowServiceError(
            f'Parameter "{label}" must be a valid UUID.',
            400,
            "INVALID_WORKFLOW_INPUT",
        )
    try:
        return str(uuid.UUID(raw_id.strip()))
    except ValueError as exc:
        raise WorkflowServiceError(
            f'Parameter "{label}" must be a valid UUID.',
            400,
            "INVALID_WORKFLOW_INPUT",
        ) from exc


def validate_list_run_params(
    limit: Any = DEFAULT_RUN_LIST_LIMIT,
    offset: Any = 0,
    status: Any = None,
) -> tuple[int, int, str | None]:
    if (
        isinstance(limit, bool)
        or not isinstance(limit, int)
        or limit <= 0
        or limit > MAX_RUN_LIST_LIMIT
    ):
        raise WorkflowServiceError(
            f'Query parameter "limit" must be an integer between 1 and {MAX_RUN_LIST_LIMIT}.',
            400,
            "INVALID_WORKFLOW_INPUT",
        )
    if (
        isinstance(offset, bool)
        or not isinstance(offset, int)
        or offset < 0
        or offset > MAX_RUN_LIST_OFFSET
    ):
        raise WorkflowServiceError(
            f'Query parameter "offset" must be an integer between 0 and {MAX_RUN_LIST_OFFSET}.',
            400,
            "INVALID_WORKFLOW_INPUT",
        )
    normalized_status: str | None = None
    if status is not None and status != "":
        if not isinstance(status, str) or status.strip() not in WORKFLOW_RUN_STATUSES:
            raise WorkflowServiceError(
                f'Invalid status filter "{status}". Allowed values: {", ".join(WORKFLOW_RUN_STATUSES)}.',
                400,
                "INVALID_WORKFLOW_INPUT",
            )
        normalized_status = status.strip()
    return limit, offset, normalized_status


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


def _serialize_run_summary(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "workflowName": row["workflow_name"],
        "knowledgeBaseId": (
            str(row["knowledge_base_id"]) if row.get("knowledge_base_id") is not None else None
        ),
        "status": row["status"],
        "executedNodes": int(row.get("executed_nodes", 0)),
        "currentNodeId": row.get("current_node_id"),
        "durationMs": row.get("duration_ms"),
        "queueWaitMs": row.get("queue_wait_ms"),
        "error": row.get("error"),
        "cancelRequestedAt": _to_iso(row.get("cancel_requested_at")),
        "createdAt": _to_iso(row["created_at"]),
        "startedAt": _to_iso(row.get("started_at")),
        "completedAt": _to_iso(row.get("completed_at")),
    }


def _sanitize_workflow_definition_snapshot(raw_def: Any) -> dict[str, Any] | None:
    """Validates and sanitizes persisted workflow_definition snapshots for safe reuse."""
    if not isinstance(raw_def, dict):
        return None
    try:
        from ..schemas import WorkflowDefinitionSchema

        validated = WorkflowDefinitionSchema.model_validate(raw_def)
        dumped = validated.model_dump(exclude_none=True)
        sanitized = sanitize_persisted_payload(dumped)
        return sanitized if isinstance(sanitized, dict) else None
    except Exception:
        return None


def _serialize_run_detail(row: dict[str, Any]) -> dict[str, Any]:
    return {
        **_serialize_run_summary(row),
        "inputMetadata": row.get("input_metadata") or {},
        "finalOutput": row.get("final_output"),
        "sources": list(row.get("sources") or []),
        "sourceReferences": list(row.get("source_references") or []),
        "workflowDefinition": _sanitize_workflow_definition_snapshot(
            row.get("workflow_definition")
        ),
    }


def _serialize_run_cancel(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "runId": str(row["id"]),
        "status": row["status"],
        "cancelRequestedAt": _to_iso(row.get("cancel_requested_at")),
        "completedAt": _to_iso(row.get("completed_at")),
        "error": row.get("error"),
    }


def _serialize_run_step(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "runId": str(row["run_id"]),
        "nodeId": row["node_id"],
        "nodeType": row["node_type"],
        "executionSequence": int(row["execution_sequence"]),
        "status": row["status"],
        "attemptCount": int(row["attempt_count"]),
        "inputSummary": row.get("input_summary"),
        "outputSummary": row.get("output_summary"),
        "selectedBranch": row.get("selected_branch"),
        "agentMetadata": row.get("agent_metadata"),
        "error": row.get("error"),
        "durationMs": row.get("duration_ms"),
        "startedAt": _to_iso(row["started_at"]),
        "completedAt": _to_iso(row.get("completed_at")),
    }


_RUN_SUMMARY_COLUMNS = """
    id,
    workflow_name,
    knowledge_base_id,
    status,
    executed_nodes,
    current_node_id,
    duration_ms,
    queue_wait_ms,
    error,
    cancel_requested_at,
    created_at,
    started_at,
    completed_at
"""

_RUN_DETAIL_COLUMNS = (
    _RUN_SUMMARY_COLUMNS
    + """,
    workflow_definition,
    input_metadata,
    final_output,
    sources,
    source_references
"""
)


def _validate_owner_user_id(user_id: Any) -> str:
    if not isinstance(user_id, str) or not user_id.strip():
        raise WorkflowServiceError(
            "Authenticated user ownership is required.",
            401,
            "AUTHENTICATION_REQUIRED",
        )
    return validate_run_uuid(user_id, "userId")


async def create_workflow_run(
    *,
    workflow_name: str,
    workflow_definition: dict[str, Any],
    knowledge_base_id: str | None,
    input_metadata: dict[str, Any],
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Inserts a newly validated user-owned persistent workflow run in 'queued' status."""
    owner_uuid = _validate_owner_user_id(user_id)
    safe_definition = sanitize_persisted_payload(workflow_definition)
    safe_input_meta = sanitize_persisted_payload(input_metadata)

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            row = await (
                await conn.execute(
                    f"""
                    INSERT INTO workflow_runs (
                        user_id,
                        workflow_name,
                        workflow_definition,
                        knowledge_base_id,
                        status,
                        input_metadata
                    )
                    VALUES (%s, %s, %s::jsonb, %s, 'queued', %s::jsonb)
                    RETURNING {_RUN_SUMMARY_COLUMNS};
                    """,
                    (
                        owner_uuid,
                        workflow_name,
                        json.dumps(safe_definition, ensure_ascii=False),
                        knowledge_base_id,
                        json.dumps(safe_input_meta, ensure_ascii=False),
                    ),
                )
            ).fetchone()

    return {
        "runId": str(row["id"]),
        "workflowName": row["workflow_name"],
        "knowledgeBaseId": (
            str(row["knowledge_base_id"]) if row.get("knowledge_base_id") is not None else None
        ),
        "status": row["status"],
        "createdAt": _to_iso(row["created_at"]),
    }


async def claim_queued_run(
    run_id: str,
    *,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any] | None:
    """Atomically transitions a queued run to 'running' and records queue wait time."""
    run_uuid = validate_run_uuid(run_id, "runId")
    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            row = await (
                await conn.execute(
                    f"""
                    UPDATE workflow_runs
                    SET status = 'running',
                        started_at = NOW(),
                        queue_wait_ms = GREATEST(
                            0,
                            FLOOR(EXTRACT(EPOCH FROM (NOW() - created_at)) * 1000)
                        )::INTEGER,
                        updated_at = NOW()
                    WHERE id = %s AND status = 'queued'
                    RETURNING {_RUN_DETAIL_COLUMNS};
                    """,
                    (run_uuid,),
                )
            ).fetchone()

    return _serialize_run_detail(row) if row is not None else None


async def record_step_start(
    run_id: str,
    *,
    execution_sequence: int,
    node_id: str,
    node_type: WorkflowNodeType | str,
    input_summary: str | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> None:
    """Persists initial 'running' state for a started node and updates run current_node_id."""
    run_uuid = validate_run_uuid(run_id, "runId")
    safe_input = _bound_summary_text(input_summary)

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            await conn.execute(
                """
                INSERT INTO workflow_run_steps (
                    run_id,
                    node_id,
                    node_type,
                    execution_sequence,
                    status,
                    attempt_count,
                    input_summary,
                    started_at
                )
                VALUES (%s, %s, %s, %s, 'running', 1, %s, NOW());
                """,
                (run_uuid, node_id, node_type, execution_sequence, safe_input),
            )
            await conn.execute(
                """
                UPDATE workflow_runs
                SET current_node_id = %s,
                    updated_at = NOW()
                WHERE id = %s AND status = 'running';
                """,
                (node_id, run_uuid),
            )


async def record_step_attempt(
    run_id: str,
    *,
    execution_sequence: int,
    attempt_count: int,
    input_summary: str | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> None:
    """Updates retry attempt count and safe input summary while a node is executing."""
    run_uuid = validate_run_uuid(run_id, "runId")
    safe_input = _bound_summary_text(input_summary)

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            await conn.execute(
                """
                UPDATE workflow_run_steps
                SET attempt_count = %s,
                    input_summary = COALESCE(%s, input_summary)
                WHERE run_id = %s
                  AND execution_sequence = %s
                  AND status = 'running';
                """,
                (attempt_count, safe_input, run_uuid, execution_sequence),
            )


async def record_step_finish(
    run_id: str,
    *,
    execution_sequence: int,
    trace_entry: dict[str, Any],
    db_pool: AsyncConnectionPool | None = None,
) -> None:
    """Persists terminal step outcome and increments executed_nodes on the parent run."""
    run_uuid = validate_run_uuid(run_id, "runId")
    safe_input = _bound_summary_text(trace_entry.get("inputSummary"))
    safe_output = _bound_summary_text(trace_entry.get("outputSummary"))
    safe_agent_meta = sanitize_agent_metadata(trace_entry.get("agentMetadata"))
    safe_error = sanitize_persisted_payload(trace_entry.get("error"))
    duration_ms = max(0, int(trace_entry.get("durationMs") or 0))
    attempt_count = max(1, int(trace_entry.get("attemptCount") or 1))
    step_status = str(trace_entry.get("status", "failed"))
    selected_branch = trace_entry.get("selectedBranch")

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            await conn.execute(
                """
                UPDATE workflow_run_steps
                SET status = %s,
                    attempt_count = %s,
                    input_summary = COALESCE(%s, input_summary),
                    output_summary = %s,
                    selected_branch = %s,
                    agent_metadata = %s::jsonb,
                    error = %s::jsonb,
                    duration_ms = %s,
                    completed_at = NOW()
                WHERE run_id = %s AND execution_sequence = %s;
                """,
                (
                    step_status,
                    attempt_count,
                    safe_input,
                    safe_output,
                    selected_branch,
                    json.dumps(safe_agent_meta, ensure_ascii=False)
                    if safe_agent_meta is not None
                    else None,
                    json.dumps(safe_error, ensure_ascii=False)
                    if safe_error is not None
                    else None,
                    duration_ms,
                    run_uuid,
                    execution_sequence,
                ),
            )
            await conn.execute(
                """
                UPDATE workflow_runs
                SET executed_nodes = GREATEST(executed_nodes, %s),
                    updated_at = NOW()
                WHERE id = %s AND status = 'running';
                """,
                (execution_sequence, run_uuid),
            )


async def finalize_workflow_run(
    run_id: str,
    *,
    status: str,
    final_output: dict[str, Any] | None = None,
    sources: list[dict[str, Any]] | None = None,
    source_references: list[str] | None = None,
    error: dict[str, str] | None = None,
    executed_nodes: int = 0,
    duration_ms: int = 0,
    db_pool: AsyncConnectionPool | None = None,
) -> tuple[dict[str, Any] | None, bool]:
    """Atomically transitions a 'running' workflow run into a terminal state."""
    if status not in TERMINAL_WORKFLOW_RUN_STATUSES:
        raise ValueError(f'Invalid terminal workflow status "{status}".')

    run_uuid = validate_run_uuid(run_id, "runId")
    safe_output = (
        sanitize_persisted_payload(final_output) if final_output is not None else None
    )
    safe_sources = sanitize_persisted_payload(sources or [])
    safe_refs = [str(ref) for ref in (source_references or [])]
    safe_error = sanitize_persisted_payload(error) if error is not None else None
    safe_duration = max(0, int(duration_ms))
    safe_executed = max(0, int(executed_nodes))

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            row = await (
                await conn.execute(
                    f"""
                    UPDATE workflow_runs
                    SET status = %s,
                        final_output = %s::jsonb,
                        sources = %s::jsonb,
                        source_references = %s::jsonb,
                        error = %s::jsonb,
                        executed_nodes = GREATEST(executed_nodes, %s),
                        current_node_id = NULL,
                        duration_ms = %s,
                        completed_at = NOW(),
                        updated_at = NOW()
                    WHERE id = %s AND status = 'running'
                    RETURNING {_RUN_DETAIL_COLUMNS};
                    """,
                    (
                        status,
                        json.dumps(safe_output, ensure_ascii=False)
                        if safe_output is not None
                        else None,
                        json.dumps(safe_sources, ensure_ascii=False),
                        json.dumps(safe_refs, ensure_ascii=False),
                        json.dumps(safe_error, ensure_ascii=False)
                        if safe_error is not None
                        else None,
                        safe_executed,
                        safe_duration,
                        run_uuid,
                    ),
                )
            ).fetchone()

            if row is not None:
                return _serialize_run_detail(row), True

            existing = await (
                await conn.execute(
                    f"SELECT {_RUN_DETAIL_COLUMNS} FROM workflow_runs WHERE id = %s;",
                    (run_uuid,),
                )
            ).fetchone()
            return (_serialize_run_detail(existing) if existing else None), False


async def request_cancel_workflow_run(
    run_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> tuple[dict[str, Any], str]:
    """Atomically cancels a queued run or records cancel_requested_at on an owned running run."""
    owner_uuid = _validate_owner_user_id(user_id)
    run_uuid = validate_run_uuid(run_id, "runId")
    queued_cancel_error = {
        "code": "WORKFLOW_CANCELLED",
        "message": "Workflow run was cancelled while queued.",
    }

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            queued_row = await (
                await conn.execute(
                    f"""
                    UPDATE workflow_runs
                    SET status = 'cancelled',
                        cancel_requested_at = COALESCE(cancel_requested_at, NOW()),
                        completed_at = NOW(),
                        duration_ms = 0,
                        current_node_id = NULL,
                        error = %s::jsonb,
                        updated_at = NOW()
                    WHERE id = %s AND user_id = %s AND status = 'queued'
                    RETURNING {_RUN_SUMMARY_COLUMNS};
                    """,
                    (json.dumps(queued_cancel_error), run_uuid, owner_uuid),
                )
            ).fetchone()
            if queued_row is not None:
                return _serialize_run_cancel(queued_row), "cancelled_queued"

            running_row = await (
                await conn.execute(
                    f"""
                    UPDATE workflow_runs
                    SET cancel_requested_at = COALESCE(cancel_requested_at, NOW()),
                        updated_at = NOW()
                    WHERE id = %s AND user_id = %s AND status = 'running'
                    RETURNING {_RUN_SUMMARY_COLUMNS};
                    """,
                    (run_uuid, owner_uuid),
                )
            ).fetchone()
            if running_row is not None:
                return _serialize_run_cancel(running_row), "cancel_requested_running"

            existing = await (
                await conn.execute(
                    f"SELECT {_RUN_SUMMARY_COLUMNS} FROM workflow_runs WHERE id = %s AND user_id = %s;",
                    (run_uuid, owner_uuid),
                )
            ).fetchone()

    if existing is None:
        raise WorkflowServiceError(
            f'Workflow run "{run_uuid}" not found.',
            404,
            "WORKFLOW_RUN_NOT_FOUND",
        )
    return _serialize_run_cancel(existing), "already_terminal"


async def recover_interrupted_runs(
    *,
    error_code: str = "SERVER_RESTARTED",
    error_message: str = "Workflow execution was interrupted by a server restart before completion.",
    db_pool: AsyncConnectionPool | None = None,
) -> list[str]:
    """Marks any leftover queued/running workflow runs and active steps as failed on startup."""
    interrupted_error = {"code": error_code, "message": error_message}
    error_json = json.dumps(interrupted_error)

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            rows = await (
                await conn.execute(
                    """
                    UPDATE workflow_runs
                    SET status = 'failed',
                        current_node_id = NULL,
                        error = %s::jsonb,
                        completed_at = NOW(),
                        updated_at = NOW()
                    WHERE status IN ('queued', 'running')
                    RETURNING id;
                    """,
                    (error_json,),
                )
            ).fetchall()

            recovered_ids = [str(row["id"]) for row in rows]
            if recovered_ids:
                await conn.execute(
                    """
                    UPDATE workflow_run_steps
                    SET status = 'failed',
                        error = %s::jsonb,
                        completed_at = NOW()
                    WHERE run_id = ANY(%s::uuid[]) AND status = 'running';
                    """,
                    (error_json, recovered_ids),
                )

    return recovered_ids


async def get_workflow_run(
    run_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Fetches detailed persisted state for a single user-owned workflow run."""
    owner_uuid = _validate_owner_user_id(user_id)
    run_uuid = validate_run_uuid(run_id, "runId")

    async with get_db_connection(db_pool) as conn:
        row = await (
            await conn.execute(
                f"SELECT {_RUN_DETAIL_COLUMNS} FROM workflow_runs WHERE id = %s AND user_id = %s;",
                (run_uuid, owner_uuid),
            )
        ).fetchone()

    if row is None:
        raise WorkflowServiceError(
            f'Workflow run "{run_uuid}" not found.',
            404,
            "WORKFLOW_RUN_NOT_FOUND",
        )
    return _serialize_run_detail(row)


async def list_workflow_runs(
    *,
    user_id: str,
    limit: int = DEFAULT_RUN_LIST_LIMIT,
    offset: int = 0,
    status: str | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Lists user-owned persisted workflow runs sorted newest first with optional status filter."""
    owner_uuid = _validate_owner_user_id(user_id)
    valid_limit, valid_offset, valid_status = validate_list_run_params(
        limit=limit, offset=offset, status=status
    )

    async with get_db_connection(db_pool) as conn:
        if valid_status is not None:
            count_row = await (
                await conn.execute(
                    "SELECT COUNT(*) AS total FROM workflow_runs WHERE user_id = %s AND status = %s;",
                    (owner_uuid, valid_status),
                )
            ).fetchone()
            rows = await (
                await conn.execute(
                    f"""
                    SELECT {_RUN_SUMMARY_COLUMNS}
                    FROM workflow_runs
                    WHERE user_id = %s AND status = %s
                    ORDER BY created_at DESC, id DESC
                    LIMIT %s OFFSET %s;
                    """,
                    (owner_uuid, valid_status, valid_limit, valid_offset),
                )
            ).fetchall()
        else:
            count_row = await (
                await conn.execute(
                    "SELECT COUNT(*) AS total FROM workflow_runs WHERE user_id = %s;",
                    (owner_uuid,),
                )
            ).fetchone()
            rows = await (
                await conn.execute(
                    f"""
                    SELECT {_RUN_SUMMARY_COLUMNS}
                    FROM workflow_runs
                    WHERE user_id = %s
                    ORDER BY created_at DESC, id DESC
                    LIMIT %s OFFSET %s;
                    """,
                    (owner_uuid, valid_limit, valid_offset),
                )
            ).fetchall()

    total = int(count_row["total"]) if count_row is not None else 0
    return {
        "runs": [_serialize_run_summary(row) for row in rows],
        "total": total,
        "limit": valid_limit,
        "offset": valid_offset,
    }


async def list_workflow_run_steps(
    run_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Lists persisted execution steps for an owned workflow run in execution order."""
    owner_uuid = _validate_owner_user_id(user_id)
    run_uuid = validate_run_uuid(run_id, "runId")

    async with get_db_connection(db_pool) as conn:
        run_row = await (
            await conn.execute(
                "SELECT id FROM workflow_runs WHERE id = %s AND user_id = %s;",
                (run_uuid, owner_uuid),
            )
        ).fetchone()
        if run_row is None:
            raise WorkflowServiceError(
                f'Workflow run "{run_uuid}" not found.',
                404,
                "WORKFLOW_RUN_NOT_FOUND",
            )

        rows = await (
            await conn.execute(
                """
                SELECT
                    ws.id,
                    ws.run_id,
                    ws.node_id,
                    ws.node_type,
                    ws.execution_sequence,
                    ws.status,
                    ws.attempt_count,
                    ws.input_summary,
                    ws.output_summary,
                    ws.selected_branch,
                    ws.agent_metadata,
                    ws.error,
                    ws.duration_ms,
                    ws.started_at,
                    ws.completed_at
                FROM workflow_run_steps ws
                JOIN workflow_runs wr ON wr.id = ws.run_id
                WHERE ws.run_id = %s AND wr.user_id = %s
                ORDER BY ws.execution_sequence ASC, ws.started_at ASC;
                """,
                (run_uuid, owner_uuid),
            )
        ).fetchall()

    steps = [_serialize_run_step(row) for row in rows]
    return {
        "runId": run_uuid,
        "totalSteps": len(steps),
        "steps": steps,
    }


class PersistentWorkflowObserver:
    """WorkflowExecutionObserver that persists live step and progress updates."""

    def __init__(
        self,
        run_id: str,
        *,
        db_pool: AsyncConnectionPool | None = None,
    ) -> None:
        self._run_id = run_id
        self._db_pool = db_pool

    async def on_node_start(
        self,
        *,
        execution_sequence: int,
        node_id: str,
        node_type: str,
        input_summary: str | None = None,
    ) -> None:
        await record_step_start(
            self._run_id,
            execution_sequence=execution_sequence,
            node_id=node_id,
            node_type=node_type,
            input_summary=input_summary,
            db_pool=self._db_pool,
        )

    async def on_node_attempt(
        self,
        *,
        execution_sequence: int,
        attempt_count: int,
        input_summary: str | None = None,
    ) -> None:
        await record_step_attempt(
            self._run_id,
            execution_sequence=execution_sequence,
            attempt_count=attempt_count,
            input_summary=input_summary,
            db_pool=self._db_pool,
        )

    async def on_node_finish(
        self,
        *,
        execution_sequence: int,
        trace_entry: dict[str, Any],
    ) -> None:
        await record_step_finish(
            self._run_id,
            execution_sequence=execution_sequence,
            trace_entry=trace_entry,
            db_pool=self._db_pool,
        )
