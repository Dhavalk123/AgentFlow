import asyncio
from contextlib import asynccontextmanager
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import os
import sys
import uuid
import pytest
from app.ai_core.builtin_tools import create_default_tool_registry
from app.ai_core.errors import DatabaseServiceError, LLMServiceError, WorkflowServiceError
from app.ai_core.tool_registry import ToolDefinition, ToolRegistry
from app.engine.workflow_run_manager import WorkflowRunManager
from app.engine.workflow_run_service import (
    build_safe_input_metadata,
    claim_queued_run,
    create_workflow_run,
    finalize_workflow_run,
    get_workflow_run,
    list_workflow_run_steps,
    list_workflow_runs,
    recover_interrupted_runs,
    record_step_attempt,
    record_step_finish,
    record_step_start,
    request_cancel_workflow_run,
)


TEST_USER_ID = "aaaaaaaa-0000-0000-0000-000000000001"


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class _FakeResult:
    def __init__(self, rows: list[dict] | None = None) -> None:
        self._rows = rows or []

    async def fetchone(self):
        return deepcopy(self._rows[0]) if self._rows else None

    async def fetchall(self):
        return deepcopy(self._rows)


class FakeWorkflowPostgresPool:
    """In-memory test double mimicking atomic SQL constraints on workflow_runs & workflow_run_steps."""

    def __init__(self) -> None:
        self.workflow_runs: dict[str, dict] = {}
        self.workflow_run_steps: list[dict] = []
        self._clock_tick = 0
        self.fail_on_step_op: str | None = None
        self.fail_on_finalize: bool = False
        self.active_connections_during_count = 0
        self.peak_active_connections = 0

    def _next_now(self) -> datetime:
        self._clock_tick += 1
        return _utc_now() + timedelta(milliseconds=self._clock_tick)

    @asynccontextmanager
    async def connection(self):
        self.active_connections_during_count += 1
        self.peak_active_connections = max(
            self.peak_active_connections, self.active_connections_during_count
        )
        conn = _FakeWorkflowConnection(self)
        try:
            yield conn
        finally:
            self.active_connections_during_count -= 1


class _FakeTransaction:
    def __init__(self, pool: FakeWorkflowPostgresPool) -> None:
        self._pool = pool
        self._runs_snap: dict[str, dict] = {}
        self._steps_snap: list[dict] = []

    async def __aenter__(self):
        self._runs_snap = deepcopy(self._pool.workflow_runs)
        self._steps_snap = deepcopy(self._pool.workflow_run_steps)
        return self

    async def __aexit__(self, exc_type, _exc, _tb):
        if exc_type is not None:
            self._pool.workflow_runs = self._runs_snap
            self._pool.workflow_run_steps = self._steps_snap


class _FakeWorkflowConnection:
    def __init__(self, pool: FakeWorkflowPostgresPool) -> None:
        self._pool = pool

    def transaction(self):
        return _FakeTransaction(self._pool)

    async def execute(self, sql: str, params: tuple | None = None) -> _FakeResult:
        q = " ".join(sql.split())
        p = params or ()

        if q.startswith("INSERT INTO workflow_runs"):
            run_id = str(uuid.uuid4())
            now = self._pool._next_now()
            row = {
                "id": run_id,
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
            self._pool.workflow_runs[run_id] = row
            return _FakeResult([row])

        if q.startswith("UPDATE workflow_runs SET status = 'running'"):
            run_id = str(p[0])
            row = self._pool.workflow_runs.get(run_id)
            if row is None or row["status"] != "queued":
                return _FakeResult([])
            now = self._pool._next_now()
            wait_ms = max(0, int((now - row["created_at"]).total_seconds() * 1000))
            row["status"] = "running"
            row["started_at"] = now
            row["queue_wait_ms"] = wait_ms
            row["updated_at"] = now
            return _FakeResult([row])

        if q.startswith("INSERT INTO workflow_run_steps"):
            if self._pool.fail_on_step_op == "start":
                raise DatabaseServiceError("Simulated DB step start failure.", 503, "DATABASE_UNAVAILABLE")
            run_id, node_id, node_type, seq, input_summary = str(p[0]), p[1], p[2], int(p[3]), p[4]
            for existing in self._pool.workflow_run_steps:
                if existing["run_id"] == run_id and existing["execution_sequence"] == seq:
                    raise RuntimeError("UNIQUE constraint failed on (run_id, execution_sequence)")
            now = self._pool._next_now()
            step = {
                "id": str(uuid.uuid4()),
                "run_id": run_id,
                "node_id": node_id,
                "node_type": node_type,
                "execution_sequence": seq,
                "status": "running",
                "attempt_count": 1,
                "input_summary": input_summary,
                "output_summary": None,
                "selected_branch": None,
                "agent_metadata": None,
                "error": None,
                "duration_ms": None,
                "started_at": now,
                "completed_at": None,
            }
            self._pool.workflow_run_steps.append(step)
            return _FakeResult([step])

        if q.startswith("UPDATE workflow_runs SET current_node_id ="):
            node_id, run_id = p[0], str(p[1])
            row = self._pool.workflow_runs.get(run_id)
            if row and row["status"] == "running":
                row["current_node_id"] = node_id
                row["updated_at"] = self._pool._next_now()
            return _FakeResult([])

        if q.startswith("UPDATE workflow_run_steps SET attempt_count ="):
            if self._pool.fail_on_step_op == "attempt":
                raise DatabaseServiceError("Simulated DB attempt failure.", 503, "DATABASE_UNAVAILABLE")
            attempt_count, input_summary, run_id, seq = int(p[0]), p[1], str(p[2]), int(p[3])
            for step in self._pool.workflow_run_steps:
                if (
                    step["run_id"] == run_id
                    and step["execution_sequence"] == seq
                    and step["status"] == "running"
                ):
                    step["attempt_count"] = attempt_count
                    if input_summary is not None:
                        step["input_summary"] = input_summary
            return _FakeResult([])

        if q.startswith("UPDATE workflow_run_steps SET status = %s, attempt_count = %s"):
            if self._pool.fail_on_step_op == "finish":
                raise DatabaseServiceError("Simulated DB step finish failure.", 503, "DATABASE_UNAVAILABLE")
            (
                step_status,
                attempt_count,
                input_summary,
                output_summary,
                selected_branch,
                agent_meta_json,
                error_json,
                duration_ms,
                run_id,
                seq,
            ) = p
            now = self._pool._next_now()
            for step in self._pool.workflow_run_steps:
                if step["run_id"] == str(run_id) and step["execution_sequence"] == int(seq):
                    step["status"] = step_status
                    step["attempt_count"] = int(attempt_count)
                    if input_summary is not None:
                        step["input_summary"] = input_summary
                    step["output_summary"] = output_summary
                    step["selected_branch"] = selected_branch
                    step["agent_metadata"] = json.loads(agent_meta_json) if agent_meta_json else None
                    step["error"] = json.loads(error_json) if error_json else None
                    step["duration_ms"] = int(duration_ms)
                    step["completed_at"] = now
            return _FakeResult([])

        if q.startswith("UPDATE workflow_runs SET executed_nodes = GREATEST"):
            seq, run_id = int(p[0]), str(p[1])
            row = self._pool.workflow_runs.get(run_id)
            if row and row["status"] == "running":
                row["executed_nodes"] = max(int(row["executed_nodes"]), seq)
                row["updated_at"] = self._pool._next_now()
            return _FakeResult([])

        if q.startswith("UPDATE workflow_runs SET status = %s, final_output ="):
            if self._pool.fail_on_finalize:
                raise DatabaseServiceError("Simulated finalize failure.", 503, "DATABASE_UNAVAILABLE")
            (
                new_status,
                final_output_json,
                sources_json,
                refs_json,
                error_json,
                executed_nodes,
                duration_ms,
                run_id,
            ) = p
            row = self._pool.workflow_runs.get(str(run_id))
            if row is None or row["status"] != "running":
                return _FakeResult([])
            now = self._pool._next_now()
            row["status"] = new_status
            row["final_output"] = json.loads(final_output_json) if final_output_json else None
            row["sources"] = json.loads(sources_json)
            row["source_references"] = json.loads(refs_json)
            row["error"] = json.loads(error_json) if error_json else None
            row["executed_nodes"] = max(int(row["executed_nodes"]), int(executed_nodes))
            row["current_node_id"] = None
            row["duration_ms"] = int(duration_ms)
            row["completed_at"] = now
            row["updated_at"] = now
            return _FakeResult([row])

        if q.startswith("UPDATE workflow_runs SET status = 'cancelled'"):
            error_json, run_id, owner_id = p[0], str(p[1]), str(p[2])
            row = self._pool.workflow_runs.get(run_id)
            if row is None or row.get("user_id") != owner_id or row["status"] != "queued":
                return _FakeResult([])
            now = self._pool._next_now()
            row["status"] = "cancelled"
            row["cancel_requested_at"] = row["cancel_requested_at"] or now
            row["completed_at"] = now
            row["duration_ms"] = 0
            row["current_node_id"] = None
            row["error"] = json.loads(error_json)
            row["updated_at"] = now
            return _FakeResult([row])

        if q.startswith("UPDATE workflow_runs SET cancel_requested_at ="):
            run_id, owner_id = str(p[0]), str(p[1])
            row = self._pool.workflow_runs.get(run_id)
            if row is None or row.get("user_id") != owner_id or row["status"] != "running":
                return _FakeResult([])
            now = self._pool._next_now()
            row["cancel_requested_at"] = row["cancel_requested_at"] or now
            row["updated_at"] = now
            return _FakeResult([row])

        if q.startswith("UPDATE workflow_runs SET status = 'failed', current_node_id = NULL"):
            error_json = p[0]
            now = self._pool._next_now()
            recovered: list[dict] = []
            for row in self._pool.workflow_runs.values():
                if row["status"] in ("queued", "running"):
                    row["status"] = "failed"
                    row["current_node_id"] = None
                    row["error"] = json.loads(error_json)
                    row["completed_at"] = now
                    row["updated_at"] = now
                    recovered.append({"id": row["id"]})
            return _FakeResult(recovered)

        if q.startswith("UPDATE workflow_run_steps SET status = 'failed', error ="):
            error_json, run_ids = p[0], {str(r) for r in p[1]}
            now = self._pool._next_now()
            for step in self._pool.workflow_run_steps:
                if step["run_id"] in run_ids and step["status"] == "running":
                    step["status"] = "failed"
                    step["error"] = json.loads(error_json)
                    step["completed_at"] = now
            return _FakeResult([])

        if q.startswith("SELECT COUNT(*) AS total FROM workflow_runs WHERE user_id = %s AND status = %s"):
            owner_id, status_val = str(p[0]), p[1]
            count = sum(
                1
                for r in self._pool.workflow_runs.values()
                if r.get("user_id") == owner_id and r["status"] == status_val
            )
            return _FakeResult([{"total": count}])

        if q.startswith("SELECT COUNT(*) AS total FROM workflow_runs WHERE user_id = %s;"):
            owner_id = str(p[0])
            count = sum(
                1 for r in self._pool.workflow_runs.values() if r.get("user_id") == owner_id
            )
            return _FakeResult([{"total": count}])

        if "FROM workflow_runs WHERE user_id = %s AND status = %s ORDER BY created_at DESC, id DESC" in q:
            owner_id, status_val, limit, offset = str(p[0]), p[1], int(p[2]), int(p[3])
            matching = [
                r
                for r in self._pool.workflow_runs.values()
                if r.get("user_id") == owner_id and r["status"] == status_val
            ]
            matching.sort(key=lambda r: (r["created_at"], r["id"]), reverse=True)
            return _FakeResult(matching[offset : offset + limit])

        if "FROM workflow_runs WHERE user_id = %s ORDER BY created_at DESC, id DESC" in q:
            owner_id, limit, offset = str(p[0]), int(p[1]), int(p[2])
            matching = [
                r for r in self._pool.workflow_runs.values() if r.get("user_id") == owner_id
            ]
            matching.sort(key=lambda r: (r["created_at"], r["id"]), reverse=True)
            return _FakeResult(matching[offset : offset + limit])

        if "FROM workflow_runs WHERE id = %s AND user_id = %s" in q:
            run_id, owner_id = str(p[0]), str(p[1])
            row = self._pool.workflow_runs.get(run_id)
            if row is None or row.get("user_id") != owner_id:
                return _FakeResult([])
            return _FakeResult([row])

        if "FROM workflow_runs WHERE id = %s;" in q:
            run_id = str(p[0])
            row = self._pool.workflow_runs.get(run_id)
            return _FakeResult([row] if row is not None else [])

        if "FROM workflow_run_steps ws JOIN workflow_runs wr" in q:
            run_id, owner_id = str(p[0]), str(p[1])
            run_row = self._pool.workflow_runs.get(run_id)
            if run_row is None or run_row.get("user_id") != owner_id:
                return _FakeResult([])
            steps = [s for s in self._pool.workflow_run_steps if s["run_id"] == run_id]
            steps.sort(key=lambda s: (s["execution_sequence"], s["started_at"]))
            return _FakeResult(steps)

        raise NotImplementedError(f"FakeWorkflowPostgresPool unsupported SQL: {q}")


def _simple_workflow_def(*, max_retries: int = 0) -> dict:
    return {
        "name": "Persistent Summary Flow",
        "entryNode": "start",
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["text"]}},
            {
                "id": "summarize",
                "type": "tool",
                "config": {
                    "toolName": "summarize_text",
                    "arguments": {"text": "{{input.text}}", "length": "short"},
                },
                "retry": {"maxRetries": max_retries},
            },
            {
                "id": "finish",
                "type": "output",
                "config": {
                    "outputs": {
                        "summary": "{{nodes.summarize.output.summary}}",
                        "model": "{{nodes.summarize.output.model}}",
                    }
                },
            },
        ],
        "edges": [
            {"source": "start", "target": "summarize"},
            {"source": "summarize", "target": "finish"},
        ],
    }


async def _async_val(val):
    return val


@pytest.mark.anyio
async def test_submit_and_execute_successful_background_run_with_live_progress_and_no_held_connections() -> None:
    pool = FakeWorkflowPostgresPool()
    started_gate = asyncio.Event()
    release_gate = asyncio.Event()
    connections_held_during_tool: list[int] = []

    async def slow_summarize(params):
        connections_held_during_tool.append(pool.active_connections_during_count)
        started_gate.set()
        await release_gate.wait()
        return {
            "summary": f"Short: {params['text'][:20]}",
            "model": "mock-gemini",
            "originalWordCount": 5,
            "summaryWordCount": 3,
            "reductionPercentage": 40.0,
        }

    reg = create_default_tool_registry(summarize_fn=slow_summarize)
    manager = WorkflowRunManager(db_pool=pool, registry=reg)  # type: ignore[arg-type]
    await manager.startup()
    try:
        submitted = await manager.submit_run(
            _simple_workflow_def(),
            {"text": "Persistent background workflow execution check."},
            user_id=TEST_USER_ID,
        )
        run_id = submitted["runId"]
        assert submitted["status"] == "queued"

        await asyncio.wait_for(started_gate.wait(), timeout=2.0)

        # Tool must not hold any DB connection while executing!
        assert connections_held_during_tool == [0]

        # Inspect live intermediate progress while 'summarize' is running
        in_flight = await get_workflow_run(run_id, user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert in_flight["status"] == "running"
        assert in_flight["currentNodeId"] == "summarize"
        assert in_flight["executedNodes"] == 1
        assert in_flight["queueWaitMs"] is not None

        in_flight_steps = await list_workflow_run_steps(run_id, user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert [(s["nodeId"], s["status"]) for s in in_flight_steps["steps"]] == [
            ("start", "completed"),
            ("summarize", "running"),
        ]
        assert "Persistent background workflow" in (in_flight_steps["steps"][1]["inputSummary"] or "")

        release_gate.set()
        await manager.wait_until_idle(timeout=2.0)

        finished = await get_workflow_run(run_id, user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert finished["status"] == "completed"
        assert finished["executedNodes"] == 3
        assert finished["currentNodeId"] is None
        assert finished["finalOutput"] == {
            "summary": "Short: Persistent backgroun",
            "model": "mock-gemini",
        }
        assert finished["durationMs"] is not None
        assert finished["completedAt"] is not None

        final_steps = await list_workflow_run_steps(run_id, user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert [(s["nodeId"], s["status"]) for s in final_steps["steps"]] == [
            ("start", "completed"),
            ("summarize", "completed"),
            ("finish", "completed"),
        ]
    finally:
        await manager.shutdown(grace_seconds=0.1)


@pytest.mark.anyio
async def test_submit_validation_and_queue_and_concurrency_limits() -> None:
    pool = FakeWorkflowPostgresPool()
    active_now = 0
    max_observed_active = 0
    release_all = asyncio.Event()

    async def tracked_summarize(params):
        nonlocal active_now, max_observed_active
        active_now += 1
        max_observed_active = max(max_observed_active, active_now)
        try:
            await release_all.wait()
            return {"summary": params["text"], "model": "mock"}
        finally:
            active_now -= 1

    reg = create_default_tool_registry(summarize_fn=tracked_summarize)
    manager = WorkflowRunManager(
        max_concurrent=2,
        max_pending=2,
        db_pool=pool,  # type: ignore[arg-type]
        registry=reg,
    )
    await manager.startup()
    try:
        # Bad workflow rejected before enqueueing
        with pytest.raises(WorkflowServiceError) as bad_wf:
            await manager.submit_run({"name": "Bad", "entryNode": "missing", "nodes": [], "edges": []}, {}, user_id=TEST_USER_ID)
        assert bad_wf.value.status_code == 400
        assert len(pool.workflow_runs) == 0

        # Bad required input rejected before enqueueing
        with pytest.raises(WorkflowServiceError) as bad_in:
            await manager.submit_run(_simple_workflow_def(), {}, user_id=TEST_USER_ID)
        assert bad_in.value.status_code == 400
        assert bad_in.value.code == "INVALID_WORKFLOW_INPUT"

        # Fill 2 concurrent slots + 2 pending slots = 4 runs accepted
        for idx in range(4):
            res = await manager.submit_run(_simple_workflow_def(), {"text": f"Job {idx}"}, user_id=TEST_USER_ID)
            assert res["status"] == "queued"

        # Wait briefly so 2 workers dequeue 2 running jobs, leaving 2 pending in queue
        await asyncio.sleep(0.03)
        assert max_observed_active == 2

        # Queue now has 2 pending -> 5th must be rejected with 429 WORKFLOW_QUEUE_FULL
        with pytest.raises(WorkflowServiceError) as qfull:
            await manager.submit_run(_simple_workflow_def(), {"text": "Overflow job"}, user_id=TEST_USER_ID)
        assert qfull.value.status_code == 429
        assert qfull.value.code == "WORKFLOW_QUEUE_FULL"

        release_all.set()
        await manager.wait_until_idle(timeout=2.0)
        assert max_observed_active <= 2
    finally:
        await manager.shutdown(grace_seconds=0.1)


@pytest.mark.anyio
async def test_workflow_failure_timeout_and_retry_metadata_persistence() -> None:
    pool = FakeWorkflowPostgresPool()
    attempts_seen = 0

    async def flaky_then_ok(params):
        nonlocal attempts_seen
        attempts_seen += 1
        if attempts_seen == 1:
            raise LLMServiceError("Temporarily overloaded.", 503, "PROVIDER_UNAVAILABLE")
        return {"summary": "Recovered on retry 2", "model": "mock"}

    reg_retry = create_default_tool_registry(summarize_fn=flaky_then_ok)
    mgr = WorkflowRunManager(db_pool=pool, registry=reg_retry)  # type: ignore[arg-type]
    await mgr.startup()
    try:
        sub = await mgr.submit_run(
            _simple_workflow_def(max_retries=2),
            {"text": "Retry check"},
            user_id=TEST_USER_ID,
            retry_backoff_seconds=0.0,
        )
        await mgr.wait_until_idle(timeout=2.0)
        run = await get_workflow_run(sub["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert run["status"] == "completed"
        steps = await list_workflow_run_steps(sub["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert steps["steps"][1]["attemptCount"] == 2
        assert steps["steps"][1]["status"] == "completed"
    finally:
        await mgr.shutdown(grace_seconds=0.1)

    # Permanent failure + timeout tests
    async def permanent_fail(_params):
        raise LLMServiceError("Bad request", 400, "INVALID_INPUT")

    reg_fail = create_default_tool_registry(summarize_fn=permanent_fail)
    mgr2 = WorkflowRunManager(db_pool=pool, registry=reg_fail)  # type: ignore[arg-type]
    await mgr2.startup()
    try:
        sub_fail = await mgr2.submit_run(_simple_workflow_def(), {"text": "Fail check"}, user_id=TEST_USER_ID)
        await mgr2.wait_until_idle(timeout=2.0)
        failed = await get_workflow_run(sub_fail["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert failed["status"] == "failed"
        assert failed["error"]["code"] == "INVALID_INPUT"
        fail_steps = await list_workflow_run_steps(sub_fail["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert [s["status"] for s in fail_steps["steps"]] == ["completed", "failed"]
    finally:
        await mgr2.shutdown(grace_seconds=0.1)

    async def slow_timeout(_params):
        await asyncio.sleep(0.5)
        return {"summary": "late"}

    reg_to = create_default_tool_registry(summarize_fn=slow_timeout)
    mgr3 = WorkflowRunManager(db_pool=pool, registry=reg_to)  # type: ignore[arg-type]
    await mgr3.startup()
    try:
        sub_to = await mgr3.submit_run(
            _simple_workflow_def(),
            {"text": "Timeout check"},
            user_id=TEST_USER_ID,
            max_duration_seconds=0.05,
        )
        await mgr3.wait_until_idle(timeout=2.0)
        timed = await get_workflow_run(sub_to["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert timed["status"] == "timed_out"
        assert timed["error"]["code"] == "WORKFLOW_TIMEOUT"
        to_steps = await list_workflow_run_steps(sub_to["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert [s["status"] for s in to_steps["steps"]] == ["completed", "timed_out"]
    finally:
        await mgr3.shutdown(grace_seconds=0.1)


@pytest.mark.anyio
async def test_queued_and_running_cancellation_and_prevent_downstream_execution() -> None:
    pool = FakeWorkflowPostgresPool()
    step1_started = asyncio.Event()
    release_step1 = asyncio.Event()
    downstream_called = False
    second_run_called = False

    async def cancellable_summarize(params):
        nonlocal downstream_called, second_run_called
        if params["text"] == "Queued job":
            second_run_called = True
        if params["text"] == "Running job":
            step1_started.set()
            await asyncio.sleep(2.0)
            return {"summary": "Should be interrupted"}
        downstream_called = True
        return {"summary": "Downstream executed"}

    # Workflow with two tool nodes in sequence after input
    two_tool_wf = {
        "name": "Cancellable Flow",
        "entryNode": "start",
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["text"]}},
            {"id": "first", "type": "tool", "config": {"toolName": "summarize_text", "arguments": {"text": "{{input.text}}"}}},
            {"id": "second", "type": "tool", "config": {"toolName": "summarize_text", "arguments": {"text": "Should not run"}}},
            {"id": "finish", "type": "output", "config": {"outputs": {"out": "{{nodes.second.output.summary}}"}}},
        ],
        "edges": [
            {"source": "start", "target": "first"},
            {"source": "first", "target": "second"},
            {"source": "second", "target": "finish"},
        ],
    }

    reg = create_default_tool_registry(summarize_fn=cancellable_summarize)
    mgr = WorkflowRunManager(
        max_concurrent=1, max_pending=2, db_pool=pool, registry=reg  # type: ignore[arg-type]
    )
    await mgr.startup()
    try:
        r1 = await mgr.submit_run(two_tool_wf, {"text": "Running job"}, user_id=TEST_USER_ID)
        await asyncio.wait_for(step1_started.wait(), timeout=2.0)

        # Submit second run while r1 holds the sole concurrency slot
        r2 = await mgr.submit_run(_simple_workflow_def(), {"text": "Queued job"}, user_id=TEST_USER_ID)

        # Cancel queued r2 first -> immediately cancelled and never starts
        c2 = await mgr.cancel_run(r2["runId"], user_id=TEST_USER_ID)
        assert c2["status"] == "cancelled"

        # Cancel running r1 -> cooperatively interrupts 'first', skips 'second' & 'finish'
        c1 = await mgr.cancel_run(r1["runId"], user_id=TEST_USER_ID)
        assert c1["cancelRequestedAt"] is not None

        await mgr.wait_until_idle(timeout=2.0)
        assert second_run_called is False
        assert downstream_called is False

        d1 = await get_workflow_run(r1["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert d1["status"] == "cancelled"
        assert d1["error"]["code"] == "WORKFLOW_CANCELLED"
        assert d1["executedNodes"] == 2
        steps1 = await list_workflow_run_steps(r1["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert [(s["nodeId"], s["status"]) for s in steps1["steps"]] == [
            ("start", "completed"),
            ("first", "cancelled"),
        ]

        # Repeated cancel is safe and preserves terminal status
        c1_again = await mgr.cancel_run(r1["runId"], user_id=TEST_USER_ID)
        assert c1_again["status"] == "cancelled"
    finally:
        release_step1.set()
        await manager_shutdown_safe(mgr)


async def manager_shutdown_safe(mgr: WorkflowRunManager) -> None:
    await mgr.shutdown(grace_seconds=0.1)


@pytest.mark.anyio
async def test_cancellation_vs_completion_race_and_terminal_immutability() -> None:
    pool = FakeWorkflowPostgresPool()
    submitted = await create_workflow_run(
        workflow_name="Race Test",
        workflow_definition=_simple_workflow_def(),
        knowledge_base_id=None,
        input_metadata={"keyCount": 1},
        user_id=TEST_USER_ID,
        db_pool=pool,  # type: ignore[arg-type]
    )
    run_id = submitted["runId"]
    await claim_queued_run(run_id, db_pool=pool)  # type: ignore[arg-type]

    # Simulate completion winning the race right before a late cancellation
    finalized, updated = await finalize_workflow_run(
        run_id,
        status="completed",
        final_output={"summary": "Winner"},
        executed_nodes=3,
        duration_ms=25,
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert updated is True
    assert finalized is not None and finalized["status"] == "completed"

    late_cancel, action = await request_cancel_workflow_run(run_id, user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert action == "already_terminal"
    assert late_cancel["status"] == "completed"

    # Terminal state cannot be overwritten by subsequent finalize_workflow_run
    late_finalize, second_updated = await finalize_workflow_run(
        run_id,
        status="failed",
        error={"code": "LATE", "message": "Should not overwrite"},
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert second_updated is False
    assert late_finalize is not None
    assert late_finalize["status"] == "completed"
    assert late_finalize["finalOutput"] == {"summary": "Winner"}


@pytest.mark.anyio
async def test_startup_recovery_and_graceful_shutdown_without_replay() -> None:
    pool = FakeWorkflowPostgresPool()

    # Pre-seed an interrupted running run (with 1 completed step and 1 dangling running step)
    r_running = await create_workflow_run(
        workflow_name="Interrupted Running",
        workflow_definition=_simple_workflow_def(),
        knowledge_base_id=None,
        input_metadata={},
        user_id=TEST_USER_ID,
        db_pool=pool,  # type: ignore[arg-type]
    )
    await claim_queued_run(r_running["runId"], db_pool=pool)  # type: ignore[arg-type]
    await record_step_start(
        r_running["runId"],
        execution_sequence=1,
        node_id="start",
        node_type="input",
        db_pool=pool,  # type: ignore[arg-type]
    )
    await record_step_finish(
        r_running["runId"],
        execution_sequence=1,
        trace_entry={
            "nodeId": "start",
            "nodeType": "input",
            "status": "completed",
            "attemptCount": 1,
            "durationMs": 2,
            "inputSummary": "keys=['text']",
            "outputSummary": "Loaded 1 input field(s).",
        },
        db_pool=pool,  # type: ignore[arg-type]
    )
    await record_step_start(
        r_running["runId"],
        execution_sequence=2,
        node_id="summarize",
        node_type="tool",
        db_pool=pool,  # type: ignore[arg-type]
    )

    # Plus an interrupted queued run
    r_queued = await create_workflow_run(
        workflow_name="Interrupted Queued",
        workflow_definition=_simple_workflow_def(),
        knowledge_base_id=None,
        input_metadata={},
        user_id=TEST_USER_ID,
        db_pool=pool,  # type: ignore[arg-type]
    )

    replayed = False

    async def detect_replay(_params):
        nonlocal replayed
        replayed = True
        return {"summary": "Should never replay"}

    reg = create_default_tool_registry(summarize_fn=detect_replay)
    mgr = WorkflowRunManager(db_pool=pool, registry=reg)  # type: ignore[arg-type]
    recovered = await mgr.startup()
    assert set(recovered) == {r_running["runId"], r_queued["runId"]}

    # Neither run is replayed after startup
    await asyncio.sleep(0.03)
    assert replayed is False

    d_run = await get_workflow_run(r_running["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert d_run["status"] == "failed"
    assert d_run["error"]["code"] == "SERVER_RESTARTED"
    s_run = await list_workflow_run_steps(r_running["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert [(s["nodeId"], s["status"]) for s in s_run["steps"]] == [
        ("start", "completed"),
        ("summarize", "failed"),
    ]
    assert s_run["steps"][1]["error"]["code"] == "SERVER_RESTARTED"

    d_q = await get_workflow_run(r_queued["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert d_q["status"] == "failed"
    assert d_q["error"]["code"] == "SERVER_RESTARTED"
    await mgr.shutdown(grace_seconds=0.1)

    # Verify shutdown cleanup cancels lingering active run cleanly
    hang_started = asyncio.Event()

    async def hanging_summarize(_params):
        hang_started.set()
        await asyncio.sleep(5.0)
        return {"summary": "never"}

    mgr2 = WorkflowRunManager(
        db_pool=pool,  # type: ignore[arg-type]
        registry=create_default_tool_registry(summarize_fn=hanging_summarize),
    )
    await mgr2.startup()
    active_sub = await mgr2.submit_run(_simple_workflow_def(), {"text": "Shutting down"}, user_id=TEST_USER_ID)
    await asyncio.wait_for(hang_started.wait(), timeout=2.0)
    await mgr2.shutdown(grace_seconds=0.05)

    active_after = await get_workflow_run(active_sub["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert active_after["status"] == "failed"
    assert active_after["error"]["code"] == "SERVER_RESTARTED"


@pytest.mark.anyio
async def test_pagination_status_filter_missing_runs_and_privacy_redaction() -> None:
    pool = FakeWorkflowPostgresPool()
    r1 = await create_workflow_run(
        workflow_name="Flow A",
        workflow_definition={"name": "Flow A", "apiKey": "AIzaSecret123456"},
        knowledge_base_id=None,
        input_metadata=build_safe_input_metadata(
            {
                "text": "X" * 1000,
                "apiKey": "secret_value",
                "dsn": "postgresql://admin:pass@db.example/prod",
            }
        ),
        user_id=TEST_USER_ID,
        db_pool=pool,  # type: ignore[arg-type]
    )
    r2 = await create_workflow_run(
        workflow_name="Flow B",
        workflow_definition={"name": "Flow B"},
        knowledge_base_id=None,
        input_metadata={},
        user_id=TEST_USER_ID,
        db_pool=pool,  # type: ignore[arg-type]
    )
    await claim_queued_run(r2["runId"], db_pool=pool)  # type: ignore[arg-type]
    await finalize_workflow_run(
        r2["runId"],
        status="completed",
        final_output={"answer": "Leak check AIzaSyDemoSecretKey123", "token": "tok_123"},
        db_pool=pool,  # type: ignore[arg-type]
    )

    # Privacy check: raw long doc text is NOT stored, and secret patterns are redacted
    d1 = await get_workflow_run(r1["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert d1["inputMetadata"]["totalCharacters"] >= 1000
    assert len(d1["inputMetadata"]["fieldPreviews"]["text"]) <= 120
    assert d1["inputMetadata"]["fieldPreviews"]["apiKey"] == "[REDACTED]"
    assert "pass@db" not in d1["inputMetadata"]["fieldPreviews"]["dsn"]
    assert pool.workflow_runs[r1["runId"]]["workflow_definition"]["apiKey"] == "[REDACTED]"

    d2 = await get_workflow_run(r2["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert d2["finalOutput"]["token"] == "[REDACTED]"
    assert "AIza" not in d2["finalOutput"]["answer"]

    # Deterministic newest-first ordering & pagination & status filter
    page = await list_workflow_runs(user_id=TEST_USER_ID, limit=1, offset=0, db_pool=pool)  # type: ignore[arg-type]
    assert page["total"] == 2
    assert [r["id"] for r in page["runs"]] == [r2["runId"]]

    queued_only = await list_workflow_runs(user_id=TEST_USER_ID, status="queued", db_pool=pool)  # type: ignore[arg-type]
    assert [r["id"] for r in queued_only["runs"]] == [r1["runId"]]

    with pytest.raises(WorkflowServiceError) as bad_uuid:
        await get_workflow_run("not-a-uuid", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert bad_uuid.value.status_code == 400

    with pytest.raises(WorkflowServiceError) as missing:
        await get_workflow_run(str(uuid.uuid4()), user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert missing.value.status_code == 404
    assert missing.value.code == "WORKFLOW_RUN_NOT_FOUND"


@pytest.mark.anyio
async def test_database_persistence_failure_aborts_run_explicitly() -> None:
    pool = FakeWorkflowPostgresPool()
    pool.fail_on_step_op = "finish"

    async def ok_sum(_params):
        return {"summary": "OK", "model": "mock"}

    mgr = WorkflowRunManager(
        db_pool=pool,  # type: ignore[arg-type]
        registry=create_default_tool_registry(summarize_fn=ok_sum),
    )
    await mgr.startup()
    try:
        sub = await mgr.submit_run(_simple_workflow_def(), {"text": "Persist error check"}, user_id=TEST_USER_ID)
        await mgr.wait_until_idle(timeout=2.0)

        run = await get_workflow_run(sub["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert run["status"] == "failed"
        assert run["error"]["code"] == "DATABASE_UNAVAILABLE"
    finally:
        await mgr.shutdown(grace_seconds=0.1)


@pytest.mark.anyio
async def test_persistent_run_preserves_citations_and_partial_agent_trace() -> None:
    pool = FakeWorkflowPostgresPool()
    kb_id = "11111111-1111-1111-1111-111111111111"

    async def mock_ask(_scoped_id, params):
        return {
            "knowledgeBaseId": kb_id,
            "answer": "Policy detail [Source 1].",
            "sources": [
                {
                    "id": 1,
                    "reference": "[Source 1]",
                    "chunkId": "c-leave-1",
                    "documentId": "d1",
                    "filename": "handbook.txt",
                    "chunkIndex": 0,
                    "score": 0.92,
                    "cited": True,
                }
            ],
            "sourceReferences": ["[Source 1]"],
        }

    async def failing_partial_agent(_payload, *, max_duration_seconds: float):
        assert max_duration_seconds > 0
        raise LLMServiceError(
            "Provider down",
            503,
            "PROVIDER_UNAVAILABLE",
            partial_execution={
                "status": "failed",
                "model": "mock-gemini",
                "stepsExecuted": 2,
                "totalToolCalls": 1,
                "sources": [
                    {
                        "chunkId": "c-agent-2",
                        "documentId": "d2",
                        "filename": "benefits.txt",
                        "chunkIndex": 1,
                        "score": 0.88,
                        "reference": "[Source 1]",
                        "cited": True,
                    }
                ],
                "sourceReferences": ["[Source 1]"],
                "trace": [
                    {
                        "step": 1,
                        "iteration": 1,
                        "toolName": "ask_knowledge_base",
                        "arguments": {"question": "benefits", "api_key": "must_redact"},
                        "status": "completed",
                        "resultSummary": "Answered using 1 chunk(s). Sources: [Source 1]. Details.",
                        "durationMs": 10,
                        "error": None,
                    }
                ],
            },
        )

    wf = {
        "name": "Persistent Agent Citations",
        "entryNode": "start",
        "knowledgeBaseId": kb_id,
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["q"]}},
            {"id": "ask_kb", "type": "tool", "config": {"toolName": "ask_knowledge_base", "arguments": {"question": "{{input.q}}"}}},
            {"id": "nested_agent", "type": "agent", "config": {"task": "Check {{nodes.ask_kb.output.answer}}"}},
            {"id": "finish", "type": "output", "config": {"outputs": {"ans": "{{nodes.nested_agent.output.answer}}"}}},
        ],
        "edges": [
            {"source": "start", "target": "ask_kb"},
            {"source": "ask_kb", "target": "nested_agent"},
            {"source": "nested_agent", "target": "finish"},
        ],
    }

    mgr = WorkflowRunManager(
        db_pool=pool,  # type: ignore[arg-type]
        registry=create_default_tool_registry(kb_ask_fn=mock_ask),
        agent_runner=failing_partial_agent,
        verify_kb_fn=lambda kid: _async_val({"id": kid}),
    )
    await mgr.startup()
    try:
        sub = await mgr.submit_run(wf, {"q": "leave and benefits"}, user_id=TEST_USER_ID)
        await mgr.wait_until_idle(timeout=2.0)

        run = await get_workflow_run(sub["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert run["status"] == "failed"
        assert run["error"]["code"] == "PROVIDER_UNAVAILABLE"

        steps = await list_workflow_run_steps(sub["runId"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert [(s["nodeId"], s["status"]) for s in steps["steps"]] == [
            ("start", "completed"),
            ("ask_kb", "completed"),
            ("nested_agent", "failed"),
        ]
        agent_step_meta = steps["steps"][2]["agentMetadata"]
        assert agent_step_meta["sourceReferences"] == []
        assert "Sources: [Source 2]." in agent_step_meta["trace"][0]["resultSummary"]
        assert agent_step_meta["trace"][0]["arguments"]["api_key"] == "[REDACTED]"
    finally:
        await mgr.shutdown(grace_seconds=0.1)


@pytest.mark.skipif(
    os.getenv("RUN_POSTGRES_INTEGRATION_TESTS") != "1",
    reason="Opt-in live PostgreSQL integration test; set RUN_POSTGRES_INTEGRATION_TESTS=1 to run.",
)
def test_opt_in_postgres_workflow_runs_lifecycle() -> None:
    from app.ai_core.knowledge_base_service import create_knowledge_base, delete_knowledge_base
    from app.auth.service import register_user
    from app.db.pool import close_db_pool, get_db_connection

    async def _run_integration() -> None:
        if sys.platform == "win32":
            assert isinstance(asyncio.get_running_loop(), asyncio.SelectorEventLoop)

        await close_db_pool()
        user_id: str | None = None
        kb_id: str | None = None
        run_ids: list[str] = []

        try:
            reg = await register_user(
                "OptIn PG Run User",
                f"optin-run-{uuid.uuid4()}@example.test",
                "StrongTestPass123!",
            )
            user_id = reg["user"]["id"]

            kb = await create_knowledge_base(
                f"Module12A-Integration-{uuid.uuid4()}",
                "Isolated workflow run persistence test KB",
                user_id=user_id,
            )
            kb_id = kb["id"]

            r1 = await create_workflow_run(
                workflow_name=f"Integration Flow 1 {uuid.uuid4()}",
                workflow_definition=_simple_workflow_def(),
                knowledge_base_id=kb_id,
                input_metadata={"keyCount": 1, "keys": ["text"]},
                user_id=user_id,
            )
            run_ids.append(r1["runId"])

            claimed = await claim_queued_run(r1["runId"])
            assert claimed is not None and claimed["status"] == "running"

            await record_step_start(
                r1["runId"], execution_sequence=1, node_id="start", node_type="input"
            )
            await record_step_finish(
                r1["runId"],
                execution_sequence=1,
                trace_entry={
                    "nodeId": "start",
                    "nodeType": "input",
                    "status": "completed",
                    "attemptCount": 1,
                    "durationMs": 1,
                    "inputSummary": "keys=['text']",
                    "outputSummary": "Loaded 1 input field(s).",
                },
            )
            finalized, updated = await finalize_workflow_run(
                r1["runId"],
                status="completed",
                final_output={"summary": "OK"},
                executed_nodes=1,
                duration_ms=5,
            )
            assert updated is True
            assert finalized is not None and finalized["status"] == "completed"

            # Terminal state immutability on cancel
            cancel_res, action = await request_cancel_workflow_run(r1["runId"], user_id=user_id)
            assert action == "already_terminal"
            assert cancel_res["status"] == "completed"

            # Deleting KB must preserve historical run and set knowledge_base_id = NULL
            await delete_knowledge_base(kb_id, user_id=user_id)
            kb_id = None
            fetched_after_kb_del = await get_workflow_run(r1["runId"], user_id=user_id)
            assert fetched_after_kb_del["knowledgeBaseId"] is None
            assert fetched_after_kb_del["status"] == "completed"

            # Queued cancel lifecycle test
            r2 = await create_workflow_run(
                workflow_name="Integration Queued Cancel",
                workflow_definition=_simple_workflow_def(),
                knowledge_base_id=None,
                input_metadata={},
                user_id=user_id,
            )
            run_ids.append(r2["runId"])
            c2, c2_action = await request_cancel_workflow_run(r2["runId"], user_id=user_id)
            assert c2_action == "cancelled_queued"
            assert c2["status"] == "cancelled"
        finally:
            if run_ids:
                try:
                    async with get_db_connection() as conn:
                        async with conn.transaction():
                            await conn.execute(
                                "DELETE FROM workflow_runs WHERE id = ANY(%s::uuid[]);",
                                (run_ids,),
                            )
                except Exception:
                    pass
            if kb_id is not None and user_id is not None:
                try:
                    await delete_knowledge_base(kb_id, user_id=user_id)
                except Exception:
                    pass
            if user_id is not None:
                try:
                    async with get_db_connection() as conn:
                        async with conn.transaction():
                            await conn.execute("DELETE FROM users WHERE id = %s;", (user_id,))
                except Exception:
                    pass
            await close_db_pool()

    if sys.platform == "win32":
        with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
            runner.run(_run_integration())
    else:
        asyncio.run(_run_integration())
