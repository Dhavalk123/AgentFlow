from contextlib import asynccontextmanager
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import uuid
import pytest
from app.ai_core.agent_team_service import validate_agent_team
from app.ai_core.errors import (
    AgentTeamServiceError,
    AuthServiceError,
    KnowledgeBaseServiceError,
    WorkflowServiceError,
)
from app.ai_core.saved_definitions_service import (
    MAX_SAVED_DEFINITION_BYTES,
    MAX_SAVED_DEFINITIONS_PER_USER,
    create_saved_agent_team,
    create_saved_workflow,
    delete_saved_agent_team,
    delete_saved_workflow,
    get_saved_agent_team,
    get_saved_workflow,
    list_saved_agent_teams,
    list_saved_workflows,
    update_saved_agent_team,
    update_saved_workflow,
)
from app.ai_core.team_templates import list_agent_team_templates
from app.auth.service import get_registration_policy, register_user
from app.config.env import get_settings, validate_security_settings
from app.engine.templates import list_workflow_templates
from app.engine.validator import validate_workflow
from app.engine.workflow_run_service import create_workflow_run, get_workflow_run

USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"
KB_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
KB_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"


class _FakeResult:
    def __init__(self, rows: list[dict] | None = None) -> None:
        self._rows = rows or []

    async def fetchone(self):
        return deepcopy(self._rows[0]) if self._rows else None

    async def fetchall(self):
        return deepcopy(self._rows)


class FakeSavedDefinitionsPool:
    """In-memory PostgreSQL double covering KBs, saved_workflows, saved_agent_teams, and workflow_runs."""

    def __init__(self) -> None:
        self.knowledge_bases: dict[str, dict] = {}
        self.saved_workflows: dict[str, dict] = {}
        self.saved_agent_teams: dict[str, dict] = {}
        self.workflow_runs: dict[str, dict] = {}
        self._tick = 0

    def _next_now(self) -> datetime:
        self._tick += 1
        return datetime.now(timezone.utc) + timedelta(milliseconds=self._tick)

    def seed_kb(self, kb_id: str, user_id: str, name: str = "Docs KB") -> None:
        now = self._next_now()
        self.knowledge_bases[kb_id] = {
            "id": kb_id,
            "user_id": user_id,
            "name": name,
            "description": "",
            "created_at": now,
            "updated_at": now,
        }

    def simulate_delete_kb(self, kb_id: str) -> None:
        self.knowledge_bases.pop(kb_id, None)
        for row in self.saved_workflows.values():
            if row.get("knowledge_base_id") == kb_id:
                row["knowledge_base_id"] = None
        for row in self.saved_agent_teams.values():
            if row.get("knowledge_base_id") == kb_id:
                row["knowledge_base_id"] = None
        for row in self.workflow_runs.values():
            if row.get("knowledge_base_id") == kb_id:
                row["knowledge_base_id"] = None

    @asynccontextmanager
    async def connection(self):
        yield _FakeSavedConn(self)


class _FakeTx:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None


class _FakeSavedConn:
    def __init__(self, pool: FakeSavedDefinitionsPool) -> None:
        self._pool = pool

    def transaction(self):
        return _FakeTx()

    async def execute(self, sql: str, params: tuple | None = None) -> _FakeResult:
        q = " ".join(sql.split())
        p = params or ()

        # KB lookup used by get_knowledge_base()
        if "FROM knowledge_bases kb WHERE kb.id = %s AND kb.user_id = %s" in q:
            kb_id, owner_id = str(p[0]), str(p[1])
            kb = self._pool.knowledge_bases.get(kb_id)
            if kb and kb["user_id"] == owner_id:
                return _FakeResult([{**kb, "document_count": 0, "chunk_count": 0}])
            return _FakeResult([])

        # saved_workflows queries
        if q.startswith("SELECT COUNT(*) AS total FROM saved_workflows"):
            owner = str(p[0])
            cnt = sum(1 for r in self._pool.saved_workflows.values() if r["user_id"] == owner)
            return _FakeResult([{"total": cnt}])

        if q.startswith("INSERT INTO saved_workflows"):
            wid = str(uuid.uuid4())
            now = self._pool._next_now()
            row = {
                "id": wid,
                "user_id": str(p[0]),
                "name": p[1],
                "description": p[2],
                "knowledge_base_id": p[3],
                "definition": json.loads(p[4]),
                "presentation": json.loads(p[5]) if p[5] is not None else None,
                "created_at": now,
                "updated_at": now,
            }
            self._pool.saved_workflows[wid] = row
            return _FakeResult([row])

        if "FROM saved_workflows WHERE user_id = %s ORDER BY" in q:
            owner = str(p[0])
            rows = [r for r in self._pool.saved_workflows.values() if r["user_id"] == owner]
            rows.sort(key=lambda r: (r["updated_at"], r["id"]), reverse=True)
            return _FakeResult(rows[: int(p[1])])

        if "FROM saved_workflows WHERE id = %s AND user_id = %s" in q:
            wid, owner = str(p[0]), str(p[1])
            row = self._pool.saved_workflows.get(wid)
            return _FakeResult([row] if row and row["user_id"] == owner else [])

        if q.startswith("UPDATE saved_workflows"):
            wid, owner = str(p[5]), str(p[6])
            row = self._pool.saved_workflows.get(wid)
            if not row or row["user_id"] != owner:
                return _FakeResult([])
            row["name"] = p[0]
            row["description"] = p[1]
            row["knowledge_base_id"] = p[2]
            row["definition"] = json.loads(p[3])
            row["presentation"] = json.loads(p[4]) if p[4] is not None else None
            row["updated_at"] = self._pool._next_now()
            return _FakeResult([row])

        if q.startswith("DELETE FROM saved_workflows"):
            wid, owner = str(p[0]), str(p[1])
            row = self._pool.saved_workflows.get(wid)
            if row and row["user_id"] == owner:
                del self._pool.saved_workflows[wid]
                return _FakeResult([{"id": wid}])
            return _FakeResult([])

        # saved_agent_teams queries
        if q.startswith("SELECT COUNT(*) AS total FROM saved_agent_teams"):
            owner = str(p[0])
            cnt = sum(1 for r in self._pool.saved_agent_teams.values() if r["user_id"] == owner)
            return _FakeResult([{"total": cnt}])

        if q.startswith("INSERT INTO saved_agent_teams"):
            tid = str(uuid.uuid4())
            now = self._pool._next_now()
            row = {
                "id": tid,
                "user_id": str(p[0]),
                "name": p[1],
                "description": p[2],
                "knowledge_base_id": p[3],
                "definition": json.loads(p[4]),
                "created_at": now,
                "updated_at": now,
            }
            self._pool.saved_agent_teams[tid] = row
            return _FakeResult([row])

        if "FROM saved_agent_teams WHERE user_id = %s ORDER BY" in q:
            owner = str(p[0])
            rows = [r for r in self._pool.saved_agent_teams.values() if r["user_id"] == owner]
            rows.sort(key=lambda r: (r["updated_at"], r["id"]), reverse=True)
            return _FakeResult(rows[: int(p[1])])

        if "FROM saved_agent_teams WHERE id = %s AND user_id = %s" in q:
            tid, owner = str(p[0]), str(p[1])
            row = self._pool.saved_agent_teams.get(tid)
            return _FakeResult([row] if row and row["user_id"] == owner else [])

        if q.startswith("UPDATE saved_agent_teams"):
            tid, owner = str(p[4]), str(p[5])
            row = self._pool.saved_agent_teams.get(tid)
            if not row or row["user_id"] != owner:
                return _FakeResult([])
            row["name"] = p[0]
            row["description"] = p[1]
            row["knowledge_base_id"] = p[2]
            row["definition"] = json.loads(p[3])
            row["updated_at"] = self._pool._next_now()
            return _FakeResult([row])

        if q.startswith("DELETE FROM saved_agent_teams"):
            tid, owner = str(p[0]), str(p[1])
            row = self._pool.saved_agent_teams.get(tid)
            if row and row["user_id"] == owner:
                del self._pool.saved_agent_teams[tid]
                return _FakeResult([{"id": tid}])
            return _FakeResult([])

        # workflow_runs snapshot queries
        if q.startswith("INSERT INTO workflow_runs"):
            rid = str(uuid.uuid4())
            now = self._pool._next_now()
            row = {
                "id": rid,
                "user_id": str(p[0]),
                "workflow_name": p[1],
                "workflow_definition": json.loads(p[2]),
                "knowledge_base_id": p[3],
                "status": "queued",
                "input_metadata": json.loads(p[4]),
                "final_output": None,
                "sources": [],
                "source_references": [],
                "error": None,
                "executed_nodes": 0,
                "current_node_id": None,
                "duration_ms": None,
                "queue_wait_ms": None,
                "cancel_requested_at": None,
                "created_at": now,
                "started_at": None,
                "completed_at": None,
                "updated_at": now,
            }
            self._pool.workflow_runs[rid] = row
            return _FakeResult([
                {
                    "id": row["id"],
                    "workflow_name": row["workflow_name"],
                    "knowledge_base_id": row["knowledge_base_id"],
                    "status": row["status"],
                    "executed_nodes": row["executed_nodes"],
                    "current_node_id": row["current_node_id"],
                    "duration_ms": row["duration_ms"],
                    "queue_wait_ms": row["queue_wait_ms"],
                    "error": row["error"],
                    "cancel_requested_at": row["cancel_requested_at"],
                    "created_at": row["created_at"],
                    "started_at": row["started_at"],
                    "completed_at": row["completed_at"],
                }
            ])

        if "FROM workflow_runs WHERE id = %s AND user_id = %s" in q:
            rid, owner = str(p[0]), str(p[1])
            row = self._pool.workflow_runs.get(rid)
            return _FakeResult([row] if row and row["user_id"] == owner else [])

        raise AssertionError(f"Unexpected SQL in FakeSavedDefinitionsPool: {q}")


def _sample_workflow(name: str = "Incident Router", kb_id: str | None = None) -> dict:
    wf: dict = {
        "name": name,
        "description": "Reusable flow",
        "entryNode": "start",
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["text"]}},
            {
                "id": "sum",
                "type": "tool",
                "config": {
                    "toolName": "ask_knowledge_base" if kb_id else "summarize_text",
                    "arguments": {"question": "{{input.text}}"} if kb_id else {"text": "{{input.text}}"},
                },
            },
            {
                "id": "end",
                "type": "output",
                "config": {"outputs": {"result": "{{nodes.sum.output.answer if kb_id else nodes.sum.output.summary}}"}},
            },
        ],
        "edges": [
            {"source": "start", "target": "sum"},
            {"source": "sum", "target": "end"},
        ],
    }
    if kb_id:
        wf["knowledgeBaseId"] = kb_id
        wf["nodes"][2]["config"]["outputs"]["result"] = "{{nodes.sum.output.answer}}"
    else:
        wf["nodes"][2]["config"]["outputs"]["result"] = "{{nodes.sum.output.summary}}"
    return wf


def _sample_team(name: str = "Incident Team", kb_id: str | None = None) -> dict:
    team: dict = {
        "name": name,
        "description": "Two-step specialists",
        "agents": [
            {
                "id": "extractor",
                "name": "Extractor",
                "role": "Structured Extractor",
                "instructions": "Extract key incident facts cleanly.",
                "allowedTools": ["search_knowledge_base"] if kb_id else ["extract_structured_data"],
                "maxSteps": 3,
            },
            {
                "id": "writer",
                "name": "Writer",
                "role": "Summary Writer",
                "instructions": "Write final concise summary.",
                "allowedTools": ["summarize_text"],
                "maxSteps": 2,
            },
        ],
    }
    if kb_id:
        team["knowledgeBaseId"] = kb_id
    return team


@pytest.mark.anyio
async def test_saved_workflow_and_team_crud_isolation_limits_and_deleted_kb_safety() -> None:
    pool = FakeSavedDefinitionsPool()
    pool.seed_kb(KB_A, USER_A, "User A Docs")
    pool.seed_kb(KB_B, USER_B, "User B Private Docs")

    # 1. Foreign KB reference is rejected (404) without saving
    with pytest.raises(KnowledgeBaseServiceError) as fk_wf:
        await create_saved_workflow(
            _sample_workflow("Steal KB", kb_id=KB_B), user_id=USER_A, db_pool=pool  # type: ignore[arg-type]
        )
    assert fk_wf.value.status_code == 404
    assert len(pool.saved_workflows) == 0

    with pytest.raises(KnowledgeBaseServiceError) as fk_team:
        await create_saved_agent_team(
            _sample_team("Steal Team KB", kb_id=KB_B), user_id=USER_A, db_pool=pool  # type: ignore[arg-type]
        )
    assert fk_team.value.status_code == 404
    assert len(pool.saved_agent_teams) == 0

    # 2. Create, list, get, update, and isolate across users
    created_wf = await create_saved_workflow(
        _sample_workflow("Alpha Flow", kb_id=KB_A),
        user_id=USER_A,
        presentation={"viewport": {"x": 10, "y": 20, "zoom": 1.0}},
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert created_wf["knowledgeBaseId"] == KB_A
    assert created_wf["knowledgeBaseMissing"] is False

    # Create immutable workflow_run snapshot from same workflow, then update & delete saved workflow
    run_created = await create_workflow_run(
        workflow_name="Alpha Flow",
        workflow_definition=_sample_workflow("Alpha Flow", kb_id=KB_A),
        knowledge_base_id=KB_A,
        input_metadata={"keyCount": 1},
        user_id=USER_A,
        db_pool=pool,  # type: ignore[arg-type]
    )

    updated_wf = await update_saved_workflow(
        created_wf["id"],
        _sample_workflow("Alpha Flow v2"),
        user_id=USER_A,
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert updated_wf["name"] == "Alpha Flow v2"

    # Historical run snapshot remains untouched ("Alpha Flow")!
    hist_detail = await get_workflow_run(run_created["runId"], user_id=USER_A, db_pool=pool)  # type: ignore[arg-type]
    assert hist_detail["workflowDefinition"]["name"] == "Alpha Flow"

    # Cross-user access returns 404 (list/get/update/delete)
    assert (await list_saved_workflows(user_id=USER_B, db_pool=pool))["total"] == 0  # type: ignore[arg-type]
    for fn in (
        lambda: get_saved_workflow(created_wf["id"], user_id=USER_B, db_pool=pool),  # type: ignore[arg-type]
        lambda: update_saved_workflow(created_wf["id"], _sample_workflow("Hack"), user_id=USER_B, db_pool=pool),  # type: ignore[arg-type]
        lambda: delete_saved_workflow(created_wf["id"], user_id=USER_B, db_pool=pool),  # type: ignore[arg-type]
    ):
        with pytest.raises(WorkflowServiceError) as cross_err:
            await fn()
        assert cross_err.value.status_code == 404

    # 3. Deleted KB safety on saved team
    created_team = await create_saved_agent_team(
        _sample_team("KB Research Team", kb_id=KB_A),
        user_id=USER_A,
        db_pool=pool,  # type: ignore[arg-type]
    )
    pool.simulate_delete_kb(KB_A)
    loaded_team = await get_saved_agent_team(created_team["id"], user_id=USER_A, db_pool=pool)  # type: ignore[arg-type]
    assert loaded_team["knowledgeBaseId"] is None
    assert loaded_team["knowledgeBaseMissing"] is True
    assert "knowledgeBaseId" not in loaded_team["definition"]

    # Cross-user team access returns 404
    with pytest.raises(AgentTeamServiceError) as team_cross:
        await delete_saved_agent_team(created_team["id"], user_id=USER_B, db_pool=pool)  # type: ignore[arg-type]
    assert team_cross.value.status_code == 404

    # 4. Size limit & per-user item cap enforcement
    oversized_wf = _sample_workflow("Oversized")
    oversized_wf["description"] = "x" * (MAX_SAVED_DEFINITION_BYTES + 100)
    with pytest.raises(WorkflowServiceError) as size_err:
        await create_saved_workflow(oversized_wf, user_id=USER_A, db_pool=pool)  # type: ignore[arg-type]
    assert size_err.value.status_code == 400

    for idx in range(MAX_SAVED_DEFINITIONS_PER_USER - 1):
        await create_saved_workflow(_sample_workflow(f"Flow {idx}"), user_id=USER_A, db_pool=pool)  # type: ignore[arg-type]
    with pytest.raises(WorkflowServiceError) as cap_err:
        await create_saved_workflow(_sample_workflow("Overflow"), user_id=USER_A, db_pool=pool)  # type: ignore[arg-type]
    assert cap_err.value.code == "SAVED_WORKFLOW_LIMIT_EXCEEDED"

    # Legacy corrupt run snapshot degrades gracefully to workflowDefinition=None
    legacy_run = await create_workflow_run(
        workflow_name="Corrupt Snapshot",
        workflow_definition={"name": "Broken", "nodes": []},
        knowledge_base_id=None,
        input_metadata={},
        user_id=USER_A,
        db_pool=pool,  # type: ignore[arg-type]
    )
    legacy_detail = await get_workflow_run(legacy_run["runId"], user_id=USER_A, db_pool=pool)  # type: ignore[arg-type]
    assert legacy_detail["workflowDefinition"] is None


@pytest.mark.anyio
async def test_controlled_registration_modes_and_production_guards(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Closed mode rejects signup
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("REGISTRATION_MODE", "closed")
    assert get_registration_policy() == {"mode": "closed", "inviteCodeRequired": False}
    with pytest.raises(AuthServiceError) as closed_err:
        await register_user("User", "closed@example.com", "StrongPass123!")
    assert closed_err.value.status_code == 403
    assert closed_err.value.code == "REGISTRATION_DISABLED"

    # Invite-only mode validates constant-time invite code
    monkeypatch.setenv("REGISTRATION_MODE", "invite_only")
    monkeypatch.setenv("REGISTRATION_INVITE_CODE", "agentflow-secret-invite-code")
    assert get_registration_policy() == {"mode": "invite_only", "inviteCodeRequired": True}
    with pytest.raises(AuthServiceError) as inv_err:
        await register_user(
            "User", "inv@example.com", "StrongPass123!", invite_code="wrong-code"
        )
    assert inv_err.value.status_code == 403
    assert inv_err.value.code == "INVALID_INVITE_CODE"

    # Production fail-closed checks
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("JWT_SECRET", "A" * 48)
    monkeypatch.setenv("COOKIE_SECURE", "true")
    monkeypatch.setenv("CORS_ORIGINS", "https://app.agentflow.example")
    monkeypatch.setenv("ALLOWED_HOSTS", "api.agentflow.example")
    monkeypatch.setenv("REGISTRATION_MODE", "open")
    monkeypatch.setenv("ALLOW_UNRESTRICTED_PRODUCTION_SIGNUP", "false")
    with pytest.raises(RuntimeError, match="unrestricted open signup"):
        validate_security_settings(get_settings())

    monkeypatch.setenv("REGISTRATION_MODE", "invite_only")
    monkeypatch.setenv("REGISTRATION_INVITE_CODE", "short")
    monkeypatch.setenv(
        "DATABASE_URL",
        "postgresql://agentflow:testpass@db.example.com/agentflow?sslmode=require",
    )
    with pytest.raises(RuntimeError, match="REGISTRATION_INVITE_CODE"):
        validate_security_settings(get_settings())

    monkeypatch.setenv("REGISTRATION_INVITE_CODE", "prod-invite-code-at-least-16-chars")
    validate_security_settings(get_settings())


def test_refined_templates_validate_and_provide_sample_inputs() -> None:
    wf_templates = list_workflow_templates()
    assert len(wf_templates) == 3
    by_id = {t["id"]: t for t in wf_templates}
    assert by_id["text-summarization"]["recommended"] is True
    assert by_id["candidate-screening"]["recommended"] is False
    assert len(by_id["text-summarization"]["sampleInputs"]) >= 1
    assert len(by_id["kb-research-summary"]["sampleInputs"]) >= 1
    for tpl in wf_templates:
        assert validate_workflow(tpl["definition"]).valid is True

    team_templates = list_agent_team_templates()
    assert len(team_templates) == 3
    for tpl in team_templates:
        assert tpl.get("sampleTask")
        assert validate_agent_team(tpl["definition"]).valid is True
