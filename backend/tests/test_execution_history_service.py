import asyncio
from contextlib import asynccontextmanager
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import uuid
import pytest
from app.ai_core.errors import (
    DatabaseServiceError,
    ExecutionHistoryServiceError,
    LLMServiceError,
)
from app.ai_core.execution_history_service import (
    ExecutionOutcome,
    build_safe_output_preview,
    build_safe_prompt_preview,
    create_execution_record,
    finalize_execution_record,
    get_execution_detail,
    get_execution_stats,
    list_executions,
    track_top_level_execution,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class _FakeResult:
    def __init__(self, rows: list[dict] | None = None) -> None:
        self._rows = rows or []

    async def fetchone(self):
        return deepcopy(self._rows[0]) if self._rows else None

    async def fetchall(self):
        return deepcopy(self._rows)


class FakeExecutionPostgresPool:
    """In-memory test double faithfully simulating unified execution_records + workflow_runs queries."""

    def __init__(self) -> None:
        self.execution_records: dict[str, dict] = {}
        self.workflow_runs: dict[str, dict] = {}
        self._clock_tick = 0
        self.fail_on_create = False
        self.fail_on_finalize = False

    def _next_now(self) -> datetime:
        self._clock_tick += 1
        return _utc_now() + timedelta(milliseconds=self._clock_tick)

    def seed_workflow_run(
        self,
        *,
        run_id: str | None = None,
        user_id: str | None = None,
        workflow_name: str = "Persistent Workflow",
        status: str = "completed",
        knowledge_base_id: str | None = None,
        duration_ms: int | None = 120,
        executed_nodes: int = 3,
        queue_wait_ms: int | None = 5,
        final_output: dict | None = None,
        error: dict | None = None,
        created_at: datetime | None = None,
    ) -> str:
        rid = run_id or str(uuid.uuid4())
        now = created_at or self._next_now()
        self.workflow_runs[rid] = {
            "id": rid,
            "user_id": user_id,
            "workflow_name": workflow_name,
            "knowledge_base_id": knowledge_base_id,
            "status": status,
            "input_metadata": {"keyCount": 1, "keys": ["text"]},
            "final_output": final_output,
            "sources": [],
            "source_references": [],
            "error": error,
            "executed_nodes": executed_nodes,
            "current_node_id": None if status != "running" else "step_2",
            "duration_ms": duration_ms,
            "queue_wait_ms": queue_wait_ms,
            "created_at": now,
            "started_at": now if status != "queued" else None,
            "completed_at": now if status in ("completed", "failed", "timed_out", "cancelled") else None,
        }
        return rid

    @asynccontextmanager
    async def connection(self):
        yield _FakeExecutionConnection(self)


class _FakeTransaction:
    def __init__(self, pool: FakeExecutionPostgresPool) -> None:
        self._pool = pool
        self._snap: dict[str, dict] = {}

    async def __aenter__(self):
        self._snap = deepcopy(self._pool.execution_records)
        return self

    async def __aexit__(self, exc_type, _exc, _tb):
        if exc_type is not None:
            self._pool.execution_records = self._snap


class _FakeExecutionConnection:
    def __init__(self, pool: FakeExecutionPostgresPool) -> None:
        self._pool = pool

    def transaction(self):
        return _FakeTransaction(self._pool)

    def _unified_rows(self) -> list[dict]:
        rows: list[dict] = []
        for rec in self._pool.execution_records.values():
            rows.append(deepcopy(rec))
        for wr in self._pool.workflow_runs.values():
            final_out = wr.get("final_output")
            preview = json.dumps(final_out)[:400] if final_out is not None else None
            rows.append(
                {
                    "id": wr["id"],
                    "user_id": wr.get("user_id"),
                    "execution_type": "workflow",
                    "operation_name": wr["workflow_name"],
                    "status": wr["status"],
                    "model": None,
                    "knowledge_base_id": wr["knowledge_base_id"],
                    "workflow_run_id": wr["id"],
                    "input_metadata": wr["input_metadata"],
                    "output_preview": preview,
                    "metrics": {
                        "executedNodes": wr["executed_nodes"],
                        "queueWaitMs": wr["queue_wait_ms"],
                        "sourceCount": len(wr["sources"]),
                        "sourceReferenceCount": len(wr["source_references"]),
                        "currentNodeId": wr["current_node_id"],
                        "persistent": True,
                    },
                    "error": wr["error"],
                    "duration_ms": wr["duration_ms"],
                    "created_at": wr["created_at"],
                    "started_at": wr["started_at"],
                    "completed_at": wr["completed_at"],
                }
            )
        return rows

    def _apply_filters(self, q: str, params: tuple) -> tuple[list[dict], int]:
        rows = self._unified_rows()
        idx = 0
        if "user_id = %s" in q:
            owner_val = str(params[idx])
            idx += 1
            rows = [r for r in rows if r.get("user_id") == owner_val]
        if "execution_type = %s" in q:
            val = params[idx]
            idx += 1
            rows = [r for r in rows if r["execution_type"] == val]
        if "status = %s" in q:
            val = params[idx]
            idx += 1
            rows = [r for r in rows if r["status"] == val]
        if "knowledge_base_id = %s" in q:
            val = str(params[idx])
            idx += 1
            rows = [r for r in rows if r["knowledge_base_id"] == val]
        if "created_at >= %s" in q:
            val = params[idx]
            idx += 1
            rows = [r for r in rows if r["created_at"] >= val]
        if "created_at <= %s" in q:
            val = params[idx]
            idx += 1
            rows = [r for r in rows if r["created_at"] <= val]
        return rows, idx

    async def execute(self, sql: str, params: tuple | None = None) -> _FakeResult:
        q = " ".join(sql.split())
        p = params or ()

        if q.startswith("INSERT INTO execution_records"):
            if self._pool.fail_on_create:
                raise DatabaseServiceError("Simulated create failure.", 503, "DATABASE_UNAVAILABLE")
            eid = str(uuid.uuid4())
            now = self._pool._next_now()
            row = {
                "id": eid,
                "user_id": p[0],
                "execution_type": p[1],
                "operation_name": p[2],
                "status": "running",
                "model": None,
                "knowledge_base_id": p[3],
                "workflow_run_id": p[4],
                "input_metadata": json.loads(p[5]),
                "output_preview": None,
                "metrics": {},
                "error": None,
                "duration_ms": None,
                "created_at": now,
                "started_at": now,
                "completed_at": None,
            }
            self._pool.execution_records[eid] = row
            return _FakeResult([row])

        if q.startswith("UPDATE execution_records SET status = 'failed', error ="):
            error_json = p[0]
            recovered: list[dict] = []
            for row in self._pool.execution_records.values():
                if row["status"] in ("queued", "running"):
                    row["status"] = "failed"
                    row["error"] = json.loads(error_json)
                    row["completed_at"] = self._pool._next_now()
                    recovered.append({"id": row["id"]})
            return _FakeResult(recovered)

        if q.startswith("UPDATE execution_records"):
            if self._pool.fail_on_finalize:
                raise DatabaseServiceError("Simulated finalize failure.", 503, "DATABASE_UNAVAILABLE")
            status_val, model_val, preview, metrics_json, error_json, duration_ms, eid = p
            row = self._pool.execution_records.get(str(eid))
            if row and row["status"] in ("queued", "running"):
                row["status"] = status_val
                if model_val is not None:
                    row["model"] = model_val
                row["output_preview"] = preview
                row["metrics"] = json.loads(metrics_json)
                row["error"] = json.loads(error_json) if error_json else None
                row["duration_ms"] = int(duration_ms)
                row["completed_at"] = self._pool._next_now()
            return _FakeResult([])

        if "SELECT COUNT(*) AS total FROM unified_executions" in q:
            rows, _ = self._apply_filters(q, p)
            return _FakeResult([{"total": len(rows)}])

        if "ORDER BY created_at DESC, id DESC LIMIT %s OFFSET %s" in q:
            rows, idx = self._apply_filters(q, p)
            limit, offset = int(p[idx]), int(p[idx + 1])
            rows.sort(key=lambda r: (r["created_at"], r["id"]), reverse=True)
            return _FakeResult(rows[offset : offset + limit])

        if "FROM unified_executions WHERE id = %s AND user_id = %s" in q:
            eid, owner_id = str(p[0]), str(p[1])
            matches = [
                r for r in self._unified_rows() if r["id"] == eid and r.get("user_id") == owner_id
            ]
            return _FakeResult(matches[:1])

        if "COUNT(*) AS total_executions" in q:
            rows, _ = self._apply_filters(q, p)
            durations = [r["duration_ms"] for r in rows if r["duration_ms"] is not None]
            return _FakeResult(
                [
                    {
                        "total_executions": len(rows),
                        "successful_executions": sum(1 for r in rows if r["status"] == "completed"),
                        "failed_executions": sum(
                            1 for r in rows if r["status"] in ("failed", "timed_out", "budget_exhausted")
                        ),
                        "cancelled_executions": sum(1 for r in rows if r["status"] == "cancelled"),
                        "in_progress_executions": sum(
                            1 for r in rows if r["status"] in ("queued", "running")
                        ),
                        "average_duration_ms": (
                            sum(durations) / len(durations) if durations else None
                        ),
                    }
                ]
            )

        if "GROUP BY execution_type" in q:
            rows, _ = self._apply_filters(q, p)
            counts: dict[str, int] = {}
            for r in rows:
                t = r["execution_type"]
                counts[t] = counts.get(t, 0) + 1
            return _FakeResult([{"execution_type": k, "cnt": v} for k, v in counts.items()])

        if "GROUP BY status" in q:
            rows, _ = self._apply_filters(q, p)
            counts = {}
            for r in rows:
                s = r["status"]
                counts[s] = counts.get(s, 0) + 1
            return _FakeResult([{"status": k, "cnt": v} for k, v in counts.items()])

        raise NotImplementedError(f"FakeExecutionPostgresPool unsupported SQL: {q}")


TEST_USER_ID = "aaaaaaaa-0000-0000-0000-000000000001"


@pytest.mark.anyio
async def test_execution_record_lifecycle_and_privacy_redaction() -> None:
    pool = FakeExecutionPostgresPool()
    kb_id = "11111111-1111-1111-1111-111111111111"

    async def ok_op():
        return {"text": "Answer with secret AIzaSecretToken1234", "model": "gemini-2.5-flash"}

    res = await track_top_level_execution(
        execution_type="llm_generation",
        operation_name="generate_text",
        user_id=TEST_USER_ID,
        knowledge_base_id=kb_id,
        input_metadata={
            "promptPreview": build_safe_prompt_preview("Prompt using postgresql://admin:pw@host/db"),
            "apiKey": "must_be_redacted",
            "hasSystemInstruction": True,
        },
        operation=ok_op,
        outcome_extractor=lambda out: ExecutionOutcome(
            status="completed",
            model=out["model"],
            output_preview=out["text"],
            metrics={"outputCharacters": len(out["text"])},
        ),
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert res["model"] == "gemini-2.5-flash"
    assert len(pool.execution_records) == 1
    rec_id = next(iter(pool.execution_records))

    detail = await get_execution_detail(rec_id, user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert detail["status"] == "completed"
    assert detail["executionType"] == "llm_generation"
    assert detail["knowledgeBaseId"] == kb_id
    assert detail["inputMetadata"]["apiKey"] == "[REDACTED]"
    assert "admin:pw@host" not in detail["inputMetadata"]["promptPreview"]
    assert "AIzaSecretToken1234" not in (detail["outputPreview"] or "")
    assert detail["metrics"]["outputCharacters"] > 0


@pytest.mark.anyio
async def test_execution_history_records_failures_timeouts_and_cancellations() -> None:
    pool = FakeExecutionPostgresPool()

    # 1. ServiceError failure with secret sanitized
    async def fail_op():
        raise LLMServiceError(
            "Provider failed with Bearer abcdef123456",
            502,
            "PROVIDER_ERROR",
            partial_execution={"model": "gemini-2.5-flash", "stepsExecuted": 2, "totalToolCalls": 1},
        )

    with pytest.raises(LLMServiceError):
        await track_top_level_execution(
            execution_type="agent",
            operation_name="run_agent",
            user_id=TEST_USER_ID,
            input_metadata={"taskLength": 10},
            operation=fail_op,
            outcome_extractor=lambda _r: ExecutionOutcome(),
            db_pool=pool,  # type: ignore[arg-type]
        )

    # 2. Timeout
    async def timeout_op():
        raise TimeoutError("timed out")

    with pytest.raises(TimeoutError):
        await track_top_level_execution(
            execution_type="rag",
            operation_name="rag_ask",
            user_id=TEST_USER_ID,
            input_metadata={"questionLength": 12},
            operation=timeout_op,
            outcome_extractor=lambda _r: ExecutionOutcome(),
            db_pool=pool,  # type: ignore[arg-type]
        )

    # 3. External cancellation
    gate = asyncio.Event()

    async def cancel_op():
        gate.set()
        await asyncio.sleep(2.0)

    task = asyncio.create_task(
        track_top_level_execution(
            execution_type="agent_team",
            operation_name="Research Team",
            user_id=TEST_USER_ID,
            input_metadata={"taskLength": 8},
            operation=cancel_op,
            outcome_extractor=lambda _r: ExecutionOutcome(),
            db_pool=pool,  # type: ignore[arg-type]
        )
    )
    await asyncio.wait_for(gate.wait(), timeout=2.0)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    listed = await list_executions(user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    statuses_by_type = {e["executionType"]: e for e in listed["executions"]}
    assert statuses_by_type["agent"]["status"] == "failed"
    assert "abcdef123456" not in statuses_by_type["agent"]["error"]["message"]
    assert statuses_by_type["agent"]["metrics"]["stepsExecuted"] == 2
    assert statuses_by_type["rag"]["status"] == "timed_out"
    assert statuses_by_type["agent_team"]["status"] == "cancelled"


@pytest.mark.anyio
async def test_duplicate_execution_prevention_for_nested_operations() -> None:
    pool = FakeExecutionPostgresPool()

    async def nested_inner_llm():
        return await track_top_level_execution(
            execution_type="llm_generation",
            operation_name="inner_llm",
            user_id=TEST_USER_ID,
            input_metadata={"promptLength": 5},
            operation=lambda: _async_val({"text": "inner", "model": "gemini-2.5-flash"}),
            outcome_extractor=lambda r: ExecutionOutcome(model=r["model"], output_preview=r["text"]),
            db_pool=pool,  # type: ignore[arg-type]
        )

    async def outer_agent():
        inner_res = await nested_inner_llm()
        return {"answer": f"Agent wrapped {inner_res['text']}", "status": "completed", "model": "gemini-2.5-flash"}

    result = await track_top_level_execution(
        execution_type="agent",
        operation_name="outer_agent",
        user_id=TEST_USER_ID,
        input_metadata={"taskLength": 15},
        operation=outer_agent,
        outcome_extractor=lambda r: ExecutionOutcome(model=r["model"], output_preview=r["answer"]),
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert result["answer"] == "Agent wrapped inner"
    # Only the outer execution must be persisted!
    assert len(pool.execution_records) == 1
    only_rec = next(iter(pool.execution_records.values()))
    assert only_rec["execution_type"] == "agent"


@pytest.mark.anyio
async def test_unified_workflow_history_filtering_pagination_stats_and_errors() -> None:
    pool = FakeExecutionPostgresPool()
    kb_a = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    kb_b = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"

    t_old = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)
    t_mid = datetime(2026, 12, 5, 10, 0, tzinfo=timezone.utc)
    t_new = datetime(2026, 12, 10, 10, 0, tzinfo=timezone.utc)

    id1 = await create_execution_record(
        execution_type="summarization",
        operation_name="summarize_text",
        user_id=TEST_USER_ID,
        input_metadata={"textLength": 100},
        db_pool=pool,  # type: ignore[arg-type]
    )
    pool.execution_records[id1]["created_at"] = t_old
    await finalize_execution_record(id1, status="completed", model="m1", duration_ms=100, db_pool=pool)  # type: ignore[arg-type]

    id2 = await create_execution_record(
        execution_type="rag",
        operation_name="ask_knowledge_base",
        user_id=TEST_USER_ID,
        knowledge_base_id=kb_a,
        input_metadata={"questionLength": 20},
        db_pool=pool,  # type: ignore[arg-type]
    )
    pool.execution_records[id2]["created_at"] = t_mid
    await finalize_execution_record(id2, status="failed", error={"code": "ERR", "message": "boom"}, duration_ms=300, db_pool=pool)  # type: ignore[arg-type]

    # Seed an existing persistent workflow run directly in workflow_runs (no duplicate row in execution_records!)
    wr_id = pool.seed_workflow_run(
        user_id=TEST_USER_ID,
        workflow_name="Persistent KB Flow",
        status="completed",
        knowledge_base_id=kb_a,
        duration_ms=200,
        final_output={"summary": "Persistent result"},
        created_at=t_new,
    )
    pool.seed_workflow_run(
        user_id=TEST_USER_ID,
        workflow_name="Other KB Cancelled",
        status="cancelled",
        knowledge_base_id=kb_b,
        duration_ms=0,
        created_at=t_mid,
    )

    # Full unified listing is newest first across both tables
    all_page1 = await list_executions(user_id=TEST_USER_ID, limit=2, offset=0, db_pool=pool)  # type: ignore[arg-type]
    assert all_page1["total"] == 4
    assert len(all_page1["executions"]) == 2
    assert all_page1["executions"][0]["id"] == wr_id
    assert all_page1["executions"][0]["workflowRunId"] == wr_id
    assert all_page1["executions"][0]["executionType"] == "workflow"
    assert all_page1["executions"][0]["metrics"]["persistent"] is True

    # Filter by KB, type, status, and date range
    kb_a_res = await list_executions(user_id=TEST_USER_ID, knowledge_base_id=kb_a, db_pool=pool)  # type: ignore[arg-type]
    assert kb_a_res["total"] == 2
    wf_only = await list_executions(user_id=TEST_USER_ID, execution_type="workflow", db_pool=pool)  # type: ignore[arg-type]
    assert wf_only["total"] == 2
    date_filtered = await list_executions(user_id=TEST_USER_ID, from_date="2026-12-06", to_date="2026-12-10", db_pool=pool)  # type: ignore[arg-type]
    assert [e["id"] for e in date_filtered["executions"]] == [wr_id]

    # Detail lookup finds persistent workflow_runs record directly by ID
    wr_detail = await get_execution_detail(wr_id, user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert wr_detail["workflowRunId"] == wr_id
    assert wr_detail["operationName"] == "Persistent KB Flow"

    # Aggregate statistics across unified records
    stats = await get_execution_stats(user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert stats["totalExecutions"] == 4
    assert stats["successfulExecutions"] == 2
    assert stats["failedExecutions"] == 1
    assert stats["cancelledExecutions"] == 1
    assert stats["averageDurationMs"] == 150.0  # (100 + 300 + 200 + 0) / 4
    assert stats["countsByType"] == {"summarization": 1, "rag": 1, "workflow": 2}
    assert stats["countsByStatus"] == {"completed": 2, "failed": 1, "cancelled": 1}

    # Invalid IDs, missing records, and invalid filters
    with pytest.raises(ExecutionHistoryServiceError) as bad_id:
        await get_execution_detail("bad-uuid", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert bad_id.value.status_code == 400

    with pytest.raises(ExecutionHistoryServiceError) as missing:
        await get_execution_detail(str(uuid.uuid4()), user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert missing.value.status_code == 404
    assert missing.value.code == "EXECUTION_NOT_FOUND"

    for bad_kw in (
        {"limit": 0},
        {"limit": 101},
        {"offset": -1},
        {"execution_type": "invalid_type"},
        {"status": "bogus"},
        {"knowledge_base_id": "not-uuid"},
        {"from_date": "not-a-date"},
        {"from_date": "2026-12-10", "to_date": "2026-12-01"},
    ):
        with pytest.raises(ExecutionHistoryServiceError) as bad_flt:
            await list_executions(**bad_kw, user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
        assert bad_flt.value.status_code == 400
        assert bad_flt.value.code == "INVALID_EXECUTION_FILTER"


@pytest.mark.anyio
async def test_database_failure_does_not_break_top_level_ai_operation() -> None:
    pool_create_fail = FakeExecutionPostgresPool()
    pool_create_fail.fail_on_create = True

    res1 = await track_top_level_execution(
        execution_type="summarization",
        operation_name="summarize_text",
        user_id=TEST_USER_ID,
        input_metadata={"textLength": 20},
        operation=lambda: _async_val({"summary": "Clean summary", "model": "gemini-2.5-flash"}),
        outcome_extractor=lambda r: ExecutionOutcome(model=r["model"], output_preview=r["summary"]),
        db_pool=pool_create_fail,  # type: ignore[arg-type]
    )
    assert res1["summary"] == "Clean summary"

    pool_finalize_fail = FakeExecutionPostgresPool()
    pool_finalize_fail.fail_on_finalize = True

    res2 = await track_top_level_execution(
        execution_type="extraction",
        operation_name="extract_structured_data",
        user_id=TEST_USER_ID,
        input_metadata={"textLength": 20},
        operation=lambda: _async_val({"data": {"name": "Alice"}, "model": "gemini-2.5-flash"}),
        outcome_extractor=lambda r: ExecutionOutcome(model=r["model"], output_preview=r["data"]),
        db_pool=pool_finalize_fail,  # type: ignore[arg-type]
    )
    assert res2["data"]["name"] == "Alice"
    assert build_safe_output_preview(None) is None

    # Buggy outcome_extractor must still finalize record as 'completed' instead of stranding 'running'
    pool_extractor_bug = FakeExecutionPostgresPool()

    def broken_extractor(_res):
        raise TypeError("Simulated extractor bug")

    res3 = await track_top_level_execution(
        execution_type="extraction",
        operation_name="extract_structured_data",
        user_id=TEST_USER_ID,
        input_metadata={"textLength": 20},
        operation=lambda: _async_val({"data": {"name": "Bob"}, "model": "gemini-2.5-flash"}),
        outcome_extractor=broken_extractor,
        db_pool=pool_extractor_bug,  # type: ignore[arg-type]
    )
    assert res3["data"]["name"] == "Bob"
    only = next(iter(pool_extractor_bug.execution_records.values()))
    assert only["status"] == "completed"


async def _async_val(val):
    return val
