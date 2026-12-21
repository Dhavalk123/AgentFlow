"""Owner-scoped PostgreSQL persistence for saved workflow and agent team definitions."""

from copy import deepcopy
from datetime import datetime, timezone
import json
import math
from typing import Any
import uuid
from psycopg_pool import AsyncConnectionPool
from ..db.pool import get_db_connection
from ..engine.validator import validate_workflow
from .agent_team_service import validate_agent_team
from .errors import AgentTeamServiceError, WorkflowServiceError
from .knowledge_base_service import get_knowledge_base

MAX_SAVED_DEFINITIONS_PER_USER = 50
MAX_SAVED_DEFINITION_BYTES = 128 * 1024
MAX_SAVED_PRESENTATION_BYTES = 8 * 1024
_ZERO_UUID_SENTINEL = "00000000-0000-0000-0000-000000000000"


def _to_iso(value: Any) -> str:
    if isinstance(value, datetime):
        utc_dt = (
            value.astimezone(timezone.utc)
            if value.tzinfo
            else value.replace(tzinfo=timezone.utc)
        )
        return utc_dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return str(value)


def _validate_owner_user_id(user_id: Any) -> str:
    if not isinstance(user_id, str) or not user_id.strip():
        raise WorkflowServiceError("Authenticated user ID is required.", 401, "AUTHENTICATION_REQUIRED")
    try:
        return str(uuid.UUID(user_id.strip()))
    except ValueError as exc:
        raise WorkflowServiceError("Invalid authenticated user ID.", 401, "INVALID_TOKEN") from exc


def _validate_saved_id(raw_id: Any, *, is_team: bool = False) -> str:
    code = "INVALID_AGENT_TEAM" if is_team else "INVALID_WORKFLOW_INPUT"
    err_cls = AgentTeamServiceError if is_team else WorkflowServiceError
    if not isinstance(raw_id, str) or not raw_id.strip():
        raise err_cls("Saved definition ID must be a valid UUID.", 400, code)
    try:
        return str(uuid.UUID(raw_id.strip()))
    except ValueError as exc:
        raise err_cls("Saved definition ID must be a valid UUID.", 400, code) from exc


def _sanitize_presentation(raw_presentation: Any) -> dict[str, Any] | None:
    if raw_presentation is None:
        return None
    if not isinstance(raw_presentation, dict):
        raise WorkflowServiceError(
            "Workflow presentation metadata must be an object.",
            400,
            "INVALID_WORKFLOW",
        )
    serialized = json.dumps(raw_presentation, ensure_ascii=False).encode("utf-8")
    if len(serialized) > MAX_SAVED_PRESENTATION_BYTES:
        raise WorkflowServiceError(
            f"Workflow presentation metadata exceeds {MAX_SAVED_PRESENTATION_BYTES} bytes.",
            400,
            "WORKFLOW_LIMIT_EXCEEDED",
        )
    viewport = raw_presentation.get("viewport")
    if viewport is None:
        return {}
    if not isinstance(viewport, dict):
        raise WorkflowServiceError("Presentation viewport must be an object.", 400, "INVALID_WORKFLOW")
    cleaned_viewport: dict[str, float] = {}
    for key in ("x", "y", "zoom"):
        val = viewport.get(key)
        if not isinstance(val, (int, float)) or isinstance(val, bool) or not math.isfinite(float(val)):
            raise WorkflowServiceError(
                f'Presentation viewport "{key}" must be a finite number.',
                400,
                "INVALID_WORKFLOW",
            )
        cleaned_viewport[key] = float(val)
    if cleaned_viewport["zoom"] <= 0:
        raise WorkflowServiceError(
            'Presentation viewport "zoom" must be positive.',
            400,
            "INVALID_WORKFLOW",
        )
    return {"viewport": cleaned_viewport}


def _extract_valid_kb_id(raw_kb_id: str | None, *, is_team: bool) -> str | None:
    if raw_kb_id is None or not str(raw_kb_id).strip():
        return None
    cleaned = str(raw_kb_id).strip()
    if cleaned == _ZERO_UUID_SENTINEL:
        err_cls = AgentTeamServiceError if is_team else WorkflowServiceError
        code = "INVALID_AGENT_TEAM" if is_team else "INVALID_WORKFLOW"
        raise err_cls(
            "Please select a real knowledge base before saving a KB-scoped definition.",
            400,
            code,
        )
    return cleaned


def _serialize_saved_workflow(row: dict[str, Any]) -> dict[str, Any]:
    raw_def = deepcopy(row.get("definition") or {})
    kb_col = str(row["knowledge_base_id"]) if row.get("knowledge_base_id") is not None else None
    kb_missing = False
    if kb_col is None and isinstance(raw_def, dict) and raw_def.get("knowledgeBaseId"):
        raw_def.pop("knowledgeBaseId", None)
        kb_missing = True
    return {
        "id": str(row["id"]),
        "name": row["name"],
        "description": row.get("description") or "",
        "knowledgeBaseId": kb_col,
        "knowledgeBaseMissing": kb_missing,
        "definition": raw_def,
        "presentation": row.get("presentation"),
        "createdAt": _to_iso(row["created_at"]),
        "updatedAt": _to_iso(row["updated_at"]),
    }


def _serialize_saved_team(row: dict[str, Any]) -> dict[str, Any]:
    raw_def = deepcopy(row.get("definition") or {})
    kb_col = str(row["knowledge_base_id"]) if row.get("knowledge_base_id") is not None else None
    kb_missing = False
    if kb_col is None and isinstance(raw_def, dict) and raw_def.get("knowledgeBaseId"):
        raw_def.pop("knowledgeBaseId", None)
        kb_missing = True
    return {
        "id": str(row["id"]),
        "name": row["name"],
        "description": row.get("description") or "",
        "knowledgeBaseId": kb_col,
        "knowledgeBaseMissing": kb_missing,
        "definition": raw_def,
        "createdAt": _to_iso(row["created_at"]),
        "updatedAt": _to_iso(row["updated_at"]),
    }


def _check_definition_size(definition_dict: dict[str, Any], *, is_team: bool) -> str:
    payload_json = json.dumps(definition_dict, ensure_ascii=False)
    if len(payload_json.encode("utf-8")) > MAX_SAVED_DEFINITION_BYTES:
        err_cls = AgentTeamServiceError if is_team else WorkflowServiceError
        code = "INVALID_AGENT_TEAM" if is_team else "WORKFLOW_LIMIT_EXCEEDED"
        raise err_cls(
            f"Saved definition exceeds maximum serialized size of {MAX_SAVED_DEFINITION_BYTES} bytes.",
            400,
            code,
        )
    return payload_json


async def _prepare_workflow_record(
    raw_definition: dict[str, Any],
    raw_presentation: Any,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None,
) -> tuple[str, str, str | None, str, str | None]:
    validated = validate_workflow(raw_definition)
    kb_id = _extract_valid_kb_id(validated.definition.knowledge_base_id, is_team=False)
    if kb_id is not None:
        await get_knowledge_base(kb_id, user_id=user_id, db_pool=db_pool)

    clean_def = dict(raw_definition)
    clean_def["name"] = validated.definition.name
    if validated.definition.description:
        clean_def["description"] = validated.definition.description
    if kb_id is not None:
        clean_def["knowledgeBaseId"] = kb_id
    else:
        clean_def.pop("knowledgeBaseId", None)

    def_json = _check_definition_size(clean_def, is_team=False)
    safe_presentation = _sanitize_presentation(raw_presentation)
    pres_json = (
        json.dumps(safe_presentation, ensure_ascii=False)
        if safe_presentation is not None
        else None
    )
    return (
        validated.definition.name,
        validated.definition.description,
        kb_id,
        def_json,
        pres_json,
    )


async def _prepare_team_record(
    raw_definition: dict[str, Any],
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None,
) -> tuple[str, str, str | None, str]:
    validated = validate_agent_team(raw_definition)
    kb_id = _extract_valid_kb_id(validated.definition.knowledge_base_id, is_team=True)
    if kb_id is not None:
        await get_knowledge_base(kb_id, user_id=user_id, db_pool=db_pool)

    clean_def = dict(raw_definition)
    clean_def["name"] = validated.definition.name
    if validated.definition.description:
        clean_def["description"] = validated.definition.description
    if kb_id is not None:
        clean_def["knowledgeBaseId"] = kb_id
    else:
        clean_def.pop("knowledgeBaseId", None)

    def_json = _check_definition_size(clean_def, is_team=True)
    return (
        validated.definition.name,
        validated.definition.description,
        kb_id,
        def_json,
    )


async def list_saved_workflows(
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    owner_uuid = _validate_owner_user_id(user_id)
    async with get_db_connection(db_pool) as conn:
        rows = await (
            await conn.execute(
                """
                SELECT id, name, description, knowledge_base_id, definition, presentation, created_at, updated_at
                FROM saved_workflows
                WHERE user_id = %s
                ORDER BY updated_at DESC, id DESC
                LIMIT %s;
                """,
                (owner_uuid, MAX_SAVED_DEFINITIONS_PER_USER),
            )
        ).fetchall()
    items = [_serialize_saved_workflow(r) for r in rows]
    return {"workflows": items, "total": len(items), "maxSaved": MAX_SAVED_DEFINITIONS_PER_USER}


async def get_saved_workflow(
    saved_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    owner_uuid = _validate_owner_user_id(user_id)
    wf_uuid = _validate_saved_id(saved_id, is_team=False)
    async with get_db_connection(db_pool) as conn:
        row = await (
            await conn.execute(
                """
                SELECT id, name, description, knowledge_base_id, definition, presentation, created_at, updated_at
                FROM saved_workflows
                WHERE id = %s AND user_id = %s;
                """,
                (wf_uuid, owner_uuid),
            )
        ).fetchone()
    if row is None:
        raise WorkflowServiceError(
            f'Saved workflow "{wf_uuid}" not found.',
            404,
            "SAVED_WORKFLOW_NOT_FOUND",
        )
    return _serialize_saved_workflow(row)


async def create_saved_workflow(
    raw_definition: dict[str, Any],
    *,
    user_id: str,
    presentation: Any = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    owner_uuid = _validate_owner_user_id(user_id)
    name, description, kb_id, def_json, pres_json = await _prepare_workflow_record(
        raw_definition, presentation, user_id=owner_uuid, db_pool=db_pool
    )
    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            count_row = await (
                await conn.execute(
                    "SELECT COUNT(*) AS total FROM saved_workflows WHERE user_id = %s;",
                    (owner_uuid,),
                )
            ).fetchone()
            total = int(count_row["total"]) if count_row is not None else 0
            if total >= MAX_SAVED_DEFINITIONS_PER_USER:
                raise WorkflowServiceError(
                    f"You have reached the maximum of {MAX_SAVED_DEFINITIONS_PER_USER} saved workflows per account. Delete or update an existing workflow.",
                    400,
                    "SAVED_WORKFLOW_LIMIT_EXCEEDED",
                )
            row = await (
                await conn.execute(
                    """
                    INSERT INTO saved_workflows (
                        user_id, name, description, knowledge_base_id, definition, presentation
                    )
                    VALUES (%s, %s, %s, %s, %s::jsonb, %s::jsonb)
                    RETURNING id, name, description, knowledge_base_id, definition, presentation, created_at, updated_at;
                    """,
                    (owner_uuid, name, description, kb_id, def_json, pres_json),
                )
            ).fetchone()
    return _serialize_saved_workflow(row)


async def update_saved_workflow(
    saved_id: str,
    raw_definition: dict[str, Any],
    *,
    user_id: str,
    presentation: Any = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    owner_uuid = _validate_owner_user_id(user_id)
    wf_uuid = _validate_saved_id(saved_id, is_team=False)
    name, description, kb_id, def_json, pres_json = await _prepare_workflow_record(
        raw_definition, presentation, user_id=owner_uuid, db_pool=db_pool
    )
    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            row = await (
                await conn.execute(
                    """
                    UPDATE saved_workflows
                    SET name = %s,
                        description = %s,
                        knowledge_base_id = %s,
                        definition = %s::jsonb,
                        presentation = %s::jsonb,
                        updated_at = NOW()
                    WHERE id = %s AND user_id = %s
                    RETURNING id, name, description, knowledge_base_id, definition, presentation, created_at, updated_at;
                    """,
                    (name, description, kb_id, def_json, pres_json, wf_uuid, owner_uuid),
                )
            ).fetchone()
    if row is None:
        raise WorkflowServiceError(
            f'Saved workflow "{wf_uuid}" not found.',
            404,
            "SAVED_WORKFLOW_NOT_FOUND",
        )
    return _serialize_saved_workflow(row)


async def delete_saved_workflow(
    saved_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    owner_uuid = _validate_owner_user_id(user_id)
    wf_uuid = _validate_saved_id(saved_id, is_team=False)
    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            row = await (
                await conn.execute(
                    "DELETE FROM saved_workflows WHERE id = %s AND user_id = %s RETURNING id;",
                    (wf_uuid, owner_uuid),
                )
            ).fetchone()
    if row is None:
        raise WorkflowServiceError(
            f'Saved workflow "{wf_uuid}" not found.',
            404,
            "SAVED_WORKFLOW_NOT_FOUND",
        )
    return {"deleted": True, "id": wf_uuid}


async def list_saved_agent_teams(
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    owner_uuid = _validate_owner_user_id(user_id)
    async with get_db_connection(db_pool) as conn:
        rows = await (
            await conn.execute(
                """
                SELECT id, name, description, knowledge_base_id, definition, created_at, updated_at
                FROM saved_agent_teams
                WHERE user_id = %s
                ORDER BY updated_at DESC, id DESC
                LIMIT %s;
                """,
                (owner_uuid, MAX_SAVED_DEFINITIONS_PER_USER),
            )
        ).fetchall()
    items = [_serialize_saved_team(r) for r in rows]
    return {"teams": items, "total": len(items), "maxSaved": MAX_SAVED_DEFINITIONS_PER_USER}


async def get_saved_agent_team(
    saved_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    owner_uuid = _validate_owner_user_id(user_id)
    team_uuid = _validate_saved_id(saved_id, is_team=True)
    async with get_db_connection(db_pool) as conn:
        row = await (
            await conn.execute(
                """
                SELECT id, name, description, knowledge_base_id, definition, created_at, updated_at
                FROM saved_agent_teams
                WHERE id = %s AND user_id = %s;
                """,
                (team_uuid, owner_uuid),
            )
        ).fetchone()
    if row is None:
        raise AgentTeamServiceError(
            f'Saved agent team "{team_uuid}" not found.',
            404,
            "SAVED_AGENT_TEAM_NOT_FOUND",
        )
    return _serialize_saved_team(row)


async def create_saved_agent_team(
    raw_definition: dict[str, Any],
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    owner_uuid = _validate_owner_user_id(user_id)
    name, description, kb_id, def_json = await _prepare_team_record(
        raw_definition, user_id=owner_uuid, db_pool=db_pool
    )
    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            count_row = await (
                await conn.execute(
                    "SELECT COUNT(*) AS total FROM saved_agent_teams WHERE user_id = %s;",
                    (owner_uuid,),
                )
            ).fetchone()
            total = int(count_row["total"]) if count_row is not None else 0
            if total >= MAX_SAVED_DEFINITIONS_PER_USER:
                raise AgentTeamServiceError(
                    f"You have reached the maximum of {MAX_SAVED_DEFINITIONS_PER_USER} saved agent teams per account. Delete or update an existing team.",
                    400,
                    "SAVED_AGENT_TEAM_LIMIT_EXCEEDED",
                )
            row = await (
                await conn.execute(
                    """
                    INSERT INTO saved_agent_teams (
                        user_id, name, description, knowledge_base_id, definition
                    )
                    VALUES (%s, %s, %s, %s, %s::jsonb)
                    RETURNING id, name, description, knowledge_base_id, definition, created_at, updated_at;
                    """,
                    (owner_uuid, name, description, kb_id, def_json),
                )
            ).fetchone()
    return _serialize_saved_team(row)


async def update_saved_agent_team(
    saved_id: str,
    raw_definition: dict[str, Any],
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    owner_uuid = _validate_owner_user_id(user_id)
    team_uuid = _validate_saved_id(saved_id, is_team=True)
    name, description, kb_id, def_json = await _prepare_team_record(
        raw_definition, user_id=owner_uuid, db_pool=db_pool
    )
    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            row = await (
                await conn.execute(
                    """
                    UPDATE saved_agent_teams
                    SET name = %s,
                        description = %s,
                        knowledge_base_id = %s,
                        definition = %s::jsonb,
                        updated_at = NOW()
                    WHERE id = %s AND user_id = %s
                    RETURNING id, name, description, knowledge_base_id, definition, created_at, updated_at;
                    """,
                    (name, description, kb_id, def_json, team_uuid, owner_uuid),
                )
            ).fetchone()
    if row is None:
        raise AgentTeamServiceError(
            f'Saved agent team "{team_uuid}" not found.',
            404,
            "SAVED_AGENT_TEAM_NOT_FOUND",
        )
    return _serialize_saved_team(row)


async def delete_saved_agent_team(
    saved_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    owner_uuid = _validate_owner_user_id(user_id)
    team_uuid = _validate_saved_id(saved_id, is_team=True)
    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            row = await (
                await conn.execute(
                    "DELETE FROM saved_agent_teams WHERE id = %s AND user_id = %s RETURNING id;",
                    (team_uuid, owner_uuid),
                )
            ).fetchone()
    if row is None:
        raise AgentTeamServiceError(
            f'Saved agent team "{team_uuid}" not found.',
            404,
            "SAVED_AGENT_TEAM_NOT_FOUND",
        )
    return {"deleted": True, "id": team_uuid}
