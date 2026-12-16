import asyncio
import httpx
import pytest
from app.ai_core.agent_service import AgentFunctionCall, AgentModelStepResult
from app.ai_core.agent_team_service import _build_handoff_context, run_agent_team
from app.ai_core.builtin_tools import create_default_tool_registry
from app.ai_core.embedding_service import EMBEDDING_TIMEOUT_MS
from app.ai_core.errors import LLMServiceError, RateLimitServiceError
from app.ai_core.llm_service import DEFAULT_RETRY_ATTEMPTS, LLMResponse, build_http_options
from app.auth.concurrency import AIConcurrencyLimiter, ai_concurrency_limiter
from app.auth.dependencies import get_current_user
from app.auth.rate_limit import rate_limiter
from app.auth.service import AuthenticatedUser
from app.engine.workflow_service import run_workflow
from app.main import MAX_MULTIPART_BODY_BYTES, app
from app.schemas import AgentTeamHandoffMetadataSchema


def _make_user(user_id: str, email: str) -> AuthenticatedUser:
    return AuthenticatedUser(
        id=user_id,
        name=f"User {user_id}",
        email=email,
        status="active",
        created_at="2026-12-01T00:00:00Z",
        updated_at="2026-12-01T00:00:00Z",
    )


def test_handoff_metadata_distinguishes_entry_and_aggregate_truncation() -> None:
    # 1. No truncation
    _, meta_none = _build_handoff_context(
        [{"agentId": "a1", "name": "A1", "role": "R1", "answer": "Short clean answer.", "sourceReferences": []}],
        max_total_chars=1000,
        max_entry_chars=500,
    )
    assert meta_none is not None
    assert meta_none["truncated"] is False
    assert meta_none["entryTruncated"] is False
    assert meta_none["aggregateTruncated"] is False
    assert meta_none["originalCharacters"] == meta_none["entryBoundedCharacters"] == meta_none["handoffCharacters"]

    # 2. Per-entry truncation only (regression for Module 13D/14B equal-length bug)
    _, meta_entry = _build_handoff_context(
        [{"agentId": "a1", "name": "A1", "role": "R1", "answer": "X" * 700, "sourceReferences": []}],
        max_total_chars=2000,
        max_entry_chars=300,
    )
    assert meta_entry is not None
    assert meta_entry["truncated"] is True
    assert meta_entry["entryTruncated"] is True
    assert meta_entry["aggregateTruncated"] is False
    assert meta_entry["originalCharacters"] > meta_entry["entryBoundedCharacters"]
    assert meta_entry["entryBoundedCharacters"] == meta_entry["handoffCharacters"]
    assert meta_entry["originalCharacters"] > meta_entry["handoffCharacters"]

    # 3. Aggregate truncation only (entries small, sum exceeds max_total_chars)
    _, meta_agg = _build_handoff_context(
        [
            {"agentId": "a1", "name": "A1", "role": "R1", "answer": "A" * 250, "sourceReferences": []},
            {"agentId": "a2", "name": "A2", "role": "R2", "answer": "B" * 250, "sourceReferences": []},
        ],
        max_total_chars=360,
        max_entry_chars=500,
    )
    assert meta_agg is not None
    assert meta_agg["truncated"] is True
    assert meta_agg["entryTruncated"] is False
    assert meta_agg["aggregateTruncated"] is True
    assert meta_agg["originalCharacters"] == meta_agg["entryBoundedCharacters"]
    assert meta_agg["entryBoundedCharacters"] > meta_agg["handoffCharacters"]

    # 4. Both entry and aggregate truncation
    _, meta_both = _build_handoff_context(
        [
            {"agentId": "a1", "name": "A1", "role": "R1", "answer": "C" * 600, "sourceReferences": []},
            {"agentId": "a2", "name": "A2", "role": "R2", "answer": "D" * 600, "sourceReferences": []},
        ],
        max_total_chars=380,
        max_entry_chars=260,
    )
    assert meta_both is not None
    assert meta_both["truncated"] is True
    assert meta_both["entryTruncated"] is True
    assert meta_both["aggregateTruncated"] is True
    assert meta_both["originalCharacters"] > meta_both["entryBoundedCharacters"] > meta_both["handoffCharacters"]

    # Backward-compatible schema acceptance
    validated_legacy = AgentTeamHandoffMetadataSchema.model_validate(
        {"truncated": False, "handoffCharacters": 50, "originalCharacters": 50, "includedAgentIds": ["a1"]}
    )
    assert validated_legacy.entryTruncated is False
    assert validated_legacy.aggregateTruncated is False


def test_concurrency_limiter_unit_bounds_and_zero_leak_cleanup() -> None:
    limiter = AIConcurrencyLimiter()
    with limiter.guard("u1", per_user_limit=1, global_limit=2):
        assert limiter.snapshot() == {"globalActive": 1, "activeUsers": 1, "perUserActive": {"u1": 1}}
        with pytest.raises(RateLimitServiceError) as user_exc:
            limiter.try_acquire("u1", per_user_limit=1, global_limit=2)
        assert user_exc.value.status_code == 429
        assert user_exc.value.code == "AI_CONCURRENCY_LIMIT"

    assert limiter.snapshot() == {"globalActive": 0, "activeUsers": 0, "perUserActive": {}}

    with pytest.raises(RuntimeError):
        with limiter.guard("u1", per_user_limit=2, global_limit=2):
            raise RuntimeError("boom")
    assert limiter.snapshot() == {"globalActive": 0, "activeUsers": 0, "perUserActive": {}}


@pytest.mark.anyio
async def test_http_per_user_and_global_concurrency_caps_and_nested_agent_execution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ai_concurrency_limiter.reset()
    rate_limiter.reset()
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")
    monkeypatch.setenv("CONCURRENCY_LIMIT_ENABLED", "true")
    monkeypatch.setenv("MAX_CONCURRENT_AI_PER_USER", "2")
    monkeypatch.setenv("MAX_CONCURRENT_AI_GLOBAL", "3")

    active_user = _make_user("user-conc-1", "u1@example.com")
    app.dependency_overrides[get_current_user] = lambda: active_user

    gate = asyncio.Event()
    entered = 0

    async def slow_llm(prompt: str, system_instruction: str | None = None, **_kw) -> LLMResponse:
        nonlocal entered
        entered += 1
        if "fail" in prompt:
            raise LLMServiceError("Provider overloaded", 503, "PROVIDER_UNAVAILABLE")
        await gate.wait()
        return LLMResponse(text=f"done:{prompt}", model="mock")

    monkeypatch.setattr("app.routes.llm.generate_ai_response", slow_llm)

    async def _noop_track(*, operation, outcome_extractor, **_kw):
        return await operation()

    monkeypatch.setattr("app.routes.llm.track_top_level_execution", _noop_track)
    monkeypatch.setattr("app.routes.agents.track_top_level_execution", _noop_track)

    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            t1 = asyncio.create_task(client.post("/api/llm/generate", json={"prompt": "one"}))
            t2 = asyncio.create_task(client.post("/api/llm/generate", json={"prompt": "two"}))
            while entered < 2:
                await asyncio.sleep(0.01)

            # 3rd overlapping request from same user is rejected fail-fast with 429
            r3 = await client.post("/api/llm/generate", json={"prompt": "three"})
            assert r3.status_code == 429
            assert r3.json()["code"] == "AI_CONCURRENCY_LIMIT"
            assert "Retry-After" in r3.headers

            # Another user takes 3rd global slot; another fails with SYSTEM_CONCURRENCY_LIMIT
            other_user = _make_user("user-conc-2", "u2@example.com")
            app.dependency_overrides[get_current_user] = lambda: other_user
            t4 = asyncio.create_task(client.post("/api/llm/generate", json={"prompt": "four"}))
            while entered < 3:
                await asyncio.sleep(0.01)

            third_user = _make_user("user-conc-3", "u3@example.com")
            app.dependency_overrides[get_current_user] = lambda: third_user
            r5 = await client.post("/api/llm/generate", json={"prompt": "five"})
            assert r5.status_code == 429
            assert r5.json()["code"] == "SYSTEM_CONCURRENCY_LIMIT"

            gate.set()
            res1, res2, res4 = await asyncio.gather(t1, t2, t4)
            assert res1.status_code == 200
            assert res2.status_code == 200
            assert res4.status_code == 200

            assert ai_concurrency_limiter.snapshot() == {
                "globalActive": 0,
                "activeUsers": 0,
                "perUserActive": {},
            }

            # Verify slot releases cleanly even on downstream failure
            err_res = await client.post("/api/llm/generate", json={"prompt": "fail now"})
            assert err_res.status_code == 503
            assert ai_concurrency_limiter.snapshot() == {
                "globalActive": 0,
                "activeUsers": 0,
                "perUserActive": {},
            }

            # Verify nested agent tool executions do NOT re-acquire or deadlock when per-user cap is 1
            monkeypatch.setenv("MAX_CONCURRENT_AI_PER_USER", "1")
            app.dependency_overrides[get_current_user] = lambda: active_user

            async def mock_sum(params: dict) -> dict:
                assert ai_concurrency_limiter.snapshot()["globalActive"] == 1
                return {"summary": "Short summary.", "originalWordCount": 4, "summaryWordCount": 2, "reductionPercentage": 50.0, "model": "mock"}

            reg = create_default_tool_registry(summarize_fn=mock_sum)
            step = 0

            async def mock_step(_c, _d, _s) -> AgentModelStepResult:
                nonlocal step
                step += 1
                if step == 1:
                    return AgentModelStepResult(
                        model="mock",
                        text="",
                        function_calls=(AgentFunctionCall(name="summarize_text", args={"text": "Hello nested call."}),),
                    )
                return AgentModelStepResult(model="mock", text="Finished nested execution.", function_calls=())

            async def fake_run_agent(params: dict, **kwargs):
                from app.ai_core.agent_service import run_agent as real_run_agent
                return await real_run_agent(params, registry=reg, model_step_fn=mock_step, **kwargs)

            monkeypatch.setattr("app.routes.agents.run_agent", fake_run_agent)
            agent_res = await client.post("/api/agents/run", json={"task": "Summarize safely"})
            assert agent_res.status_code == 200
            assert agent_res.json()["status"] == "completed"
            assert ai_concurrency_limiter.snapshot() == {
                "globalActive": 0,
                "activeUsers": 0,
                "perUserActive": {},
            }
    finally:
        app.dependency_overrides.clear()
        ai_concurrency_limiter.reset()
        rate_limiter.reset()


@pytest.mark.anyio
async def test_chunked_multipart_upload_enforces_streaming_size_limit_and_field_bounds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ai_concurrency_limiter.reset()
    rate_limiter.reset()
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")
    monkeypatch.setenv("CONCURRENCY_LIMIT_ENABLED", "false")

    active_user = _make_user("user-upload-1", "upload@example.com")
    app.dependency_overrides[get_current_user] = lambda: active_user

    boundary = "----AgentFlowChunkedBoundary"

    async def stream_oversized_multipart():
        yield (
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="file"; filename="huge.txt"\r\n'
            "Content-Type: text/plain\r\n\r\n"
        ).encode("utf-8")
        chunk = b"A" * (512 * 1024)
        total_chunks = (MAX_MULTIPART_BODY_BYTES // len(chunk)) + 2
        for _ in range(total_chunks):
            yield chunk
        yield f"\r\n--{boundary}--\r\n".encode("utf-8")

    async def stream_valid_chunked_txt():
        body = (
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="file"; filename="note.txt"\r\n'
            "Content-Type: text/plain\r\n\r\n"
            "Chunked UTF-8 payload without Content-Length.\r\n"
            f"--{boundary}--\r\n"
        ).encode("utf-8")
        for i in range(0, len(body), 16):
            yield body[i : i + 16]

    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            # 1. Oversized chunked multipart upload without Content-Length stops cleanly at 413
            oversized = await client.post(
                "/api/documents/process",
                content=stream_oversized_multipart(),
                headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
            )
            assert oversized.status_code == 413
            assert oversized.json()["code"] == "FILE_TOO_LARGE"

            # 2. Valid chunked multipart upload without Content-Length succeeds
            valid = await client.post(
                "/api/documents/process",
                content=stream_valid_chunked_txt(),
                headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
            )
            assert valid.status_code == 200
            assert valid.json()["text"] == "Chunked UTF-8 payload without Content-Length."

            # 3. Excessive form field count (>20 fields) rejected cleanly
            many_fields = {f"f{i}": "1" for i in range(25)}
            too_many = await client.post(
                "/api/documents/process",
                files={"file": ("small.txt", b"Hello", "text/plain")},
                data=many_fields,
            )
            assert too_many.status_code == 400
            assert too_many.json()["code"] == "INVALID_UPLOAD"
    finally:
        app.dependency_overrides.clear()
        ai_concurrency_limiter.reset()
        rate_limiter.reset()


@pytest.mark.anyio
async def test_background_workflow_submit_releases_http_slot_immediately_and_avoids_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ai_concurrency_limiter.reset()
    rate_limiter.reset()
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")
    monkeypatch.setenv("CONCURRENCY_LIMIT_ENABLED", "true")
    monkeypatch.setenv("MAX_CONCURRENT_AI_PER_USER", "1")
    monkeypatch.setenv("MAX_CONCURRENT_AI_GLOBAL", "2")

    user = _make_user("user-bg-1", "bg@example.com")
    app.dependency_overrides[get_current_user] = lambda: user

    async def fake_submit_run(_workflow, _inputs, *, user_id: str):
        assert ai_concurrency_limiter.snapshot() == {
            "globalActive": 1,
            "activeUsers": 1,
            "perUserActive": {user_id: 1},
        }
        return {
            "runId": "22222222-2222-2222-2222-222222222222",
            "workflowName": "Queued Flow",
            "status": "queued",
            "knowledgeBaseId": None,
            "createdAt": "2026-12-16T00:00:00Z",
        }

    monkeypatch.setattr("app.routes.workflows.workflow_run_manager.submit_run", fake_submit_run)

    minimal_workflow = {
        "name": "Queued Flow",
        "entryNode": "start",
        "nodes": [
            {"id": "start", "type": "input", "label": "Start", "config": {"requiredFields": ["text"]}},
            {"id": "end", "type": "output", "label": "End", "config": {"outputs": {"echo": "{{input.text}}"}}},
        ],
        "edges": [{"source": "start", "target": "end"}],
    }

    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            r1 = await client.post("/api/workflows/runs", json={"workflow": minimal_workflow, "inputs": {"text": "hi"}})
            assert r1.status_code == 202
            assert ai_concurrency_limiter.snapshot() == {
                "globalActive": 0,
                "activeUsers": 0,
                "perUserActive": {},
            }

            # Subsequent enqueue succeeds cleanly while sync cap=1 because prior HTTP slot released on 202
            r2 = await client.post("/api/workflows/runs", json={"workflow": minimal_workflow, "inputs": {"text": "hi2"}})
            assert r2.status_code == 202
            assert ai_concurrency_limiter.snapshot()["globalActive"] == 0
    finally:
        app.dependency_overrides.clear()
        ai_concurrency_limiter.reset()
        rate_limiter.reset()


@pytest.mark.anyio
async def test_nested_workflow_agent_team_preserves_corrected_handoff_and_deadlines() -> None:
    seen_budgets: list[float] = []

    async def mock_member_runner(
        _params: dict,
        *,
        max_duration_seconds: float,
        system_instruction: str | None = None,
        **_kw,
    ) -> dict:
        seen_budgets.append(max_duration_seconds)
        if "Extractor" in (system_instruction or ""):
            answer = "Extracted items: " + ("Z" * 1100)
        else:
            answer = "Concise final executive brief."
        return {
            "answer": answer,
            "status": "completed",
            "model": "mock-gemini",
            "stepsExecuted": 1,
            "totalToolCalls": 0,
            "sourceReferences": [],
            "sources": [],
            "trace": [],
            "durationMs": 5,
        }

    async def team_runner_proxy(team_def, raw_task, *, max_duration_seconds: float, **_kw):
        return await run_agent_team(
            team_def,
            raw_task,
            max_duration_seconds=max_duration_seconds,
            agent_runner=mock_member_runner,
        )

    workflow_def = {
        "name": "Nested Team Handoff Workflow",
        "entryNode": "intake",
        "nodes": [
            {"id": "intake", "type": "input", "label": "Intake", "config": {"requiredFields": ["text"]}},
            {
                "id": "team_node",
                "type": "agent_team",
                "label": "Analyst Team",
                "config": {
                    "task": "{{input.text}}",
                    "team": {
                        "name": "Two Stage Team",
                        "agents": [
                            {
                                "id": "a1",
                                "name": "Agent One",
                                "role": "Extractor",
                                "instructions": "Produce long extracted findings.",
                                "allowedTools": [],
                                "maxSteps": 2,
                            },
                            {
                                "id": "a2",
                                "name": "Agent Two",
                                "role": "Summarizer",
                                "instructions": "Summarize findings.",
                                "allowedTools": [],
                                "maxSteps": 2,
                            },
                        ],
                    },
                },
            },
            {
                "id": "out",
                "type": "output",
                "label": "Output",
                "config": {
                    "outputs": {
                        "agentResults": "{{nodes.team_node.output.agentResults}}",
                    }
                },
            },
        ],
        "edges": [
            {"source": "intake", "target": "team_node"},
            {"source": "team_node", "target": "out"},
        ],
    }

    res = await run_workflow(
        workflow_def,
        {"text": "Analyze report."},
        team_runner=team_runner_proxy,
        max_duration_seconds=12.0,
    )
    assert res["status"] == "completed"
    member2_hm = res["finalOutput"]["agentResults"][1]["handoffMetadata"]
    assert member2_hm["truncated"] is True
    assert member2_hm["entryTruncated"] is True
    assert member2_hm["aggregateTruncated"] is False
    assert member2_hm["originalCharacters"] > member2_hm["entryBoundedCharacters"]
    assert member2_hm["entryBoundedCharacters"] == member2_hm["handoffCharacters"]
    assert len(seen_budgets) == 2
    assert all(0 < b <= 12.0 for b in seen_budgets)

    # Also verify embedding HTTP client uses the same bounded retry policy
    emb_opts = build_http_options(EMBEDDING_TIMEOUT_MS)
    assert emb_opts.timeout == EMBEDDING_TIMEOUT_MS
    assert emb_opts.retry_options is not None
    assert emb_opts.retry_options.attempts == DEFAULT_RETRY_ATTEMPTS
    assert set(emb_opts.retry_options.http_status_codes or []) == {429, 503}
