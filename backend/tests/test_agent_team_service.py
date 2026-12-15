import asyncio
import pytest
from app.ai_core.agent_service import AgentFunctionCall, AgentModelStepResult
from app.ai_core.agent_team_service import (
    MAX_HANDOFF_CONTEXT_CHARS,
    _build_handoff_context,
    run_agent_team,
    validate_agent_team,
)
from app.ai_core.builtin_tools import create_default_tool_registry
from app.ai_core.errors import (
    AgentTeamServiceError,
    KnowledgeBaseServiceError,
    LLMServiceError,
    WorkflowServiceError,
)
from app.ai_core.team_templates import list_agent_team_templates
from app.engine.validator import validate_workflow
from app.engine.workflow_run_manager import WorkflowRunManager
from app.engine.workflow_run_service import get_workflow_run, list_workflow_run_steps
from app.engine.workflow_service import run_workflow
from tests.test_workflow_run_service import FakeWorkflowPostgresPool


async def _kb_ok(kb_id: str) -> dict:
    return {"id": kb_id, "name": "Test KB"}


@pytest.mark.anyio
async def test_team_templates_validate_and_specialize_roles() -> None:
    templates = list_agent_team_templates()
    assert len(templates) == 3
    assert [t["id"] for t in templates] == [
        "research-and-review",
        "customer-support",
        "document-analysis",
    ]
    for tpl in templates:
        res = validate_agent_team(tpl["definition"])
        assert res.valid is True
        assert 1 <= res.agent_count <= 4
        # Ensure genuine multi-role specialization (distinct agent names/tools)
        assert len({m.name for m in res.definition.agents}) == res.agent_count


def test_validate_agent_team_rejects_invalid_definitions_and_kb_overrides() -> None:
    # Duplicate agent IDs
    with pytest.raises(AgentTeamServiceError) as dup_exc:
        validate_agent_team(
            {
                "name": "Dup Team",
                "agents": [
                    {"id": "a1", "name": "One", "role": "R1", "instructions": "Do 1"},
                    {"id": "a1", "name": "Two", "role": "R2", "instructions": "Do 2"},
                ],
            }
        )
    assert dup_exc.value.code == "DUPLICATE_AGENT_ID"

    # Unknown tool
    with pytest.raises(AgentTeamServiceError) as tool_exc:
        validate_agent_team(
            {
                "name": "Bad Tool Team",
                "agents": [
                    {
                        "id": "a1",
                        "name": "One",
                        "role": "R1",
                        "instructions": "Do 1",
                        "allowedTools": ["shell_exec"],
                    }
                ],
            }
        )
    assert tool_exc.value.code == "UNKNOWN_TOOL"

    # KB tool without team knowledgeBaseId
    with pytest.raises(AgentTeamServiceError) as kb_req_exc:
        validate_agent_team(
            {
                "name": "Missing KB Scope",
                "agents": [
                    {
                        "id": "researcher",
                        "name": "Researcher",
                        "role": "Search",
                        "instructions": "Search KB",
                        "allowedTools": ["search_knowledge_base"],
                    }
                ],
            }
        )
    assert kb_req_exc.value.code == "KNOWLEDGE_BASE_SCOPE_REQUIRED"

    # Agent trying to override knowledgeBaseId
    with pytest.raises(AgentTeamServiceError) as override_exc:
        validate_agent_team(
            {
                "name": "Override Attempt",
                "knowledgeBaseId": "11111111-1111-1111-1111-111111111111",
                "agents": [
                    {
                        "id": "a1",
                        "name": "One",
                        "role": "R1",
                        "instructions": "Do 1",
                        "knowledgeBaseId": "22222222-2222-2222-2222-222222222222",
                    }
                ],
            }
        )
    assert override_exc.value.code == "INVALID_AGENT_TEAM"

    # Too many agents (> 4)
    with pytest.raises(AgentTeamServiceError) as limit_exc:
        validate_agent_team(
            {
                "name": "Oversized Team",
                "agents": [
                    {"id": f"a{i}", "name": f"Agent {i}", "role": "R", "instructions": "Do"}
                    for i in range(5)
                ],
            }
        )
    assert limit_exc.value.code == "TEAM_LIMIT_EXCEEDED"

    # maxSteps > 5
    with pytest.raises(AgentTeamServiceError) as steps_exc:
        validate_agent_team(
            {
                "name": "Too Many Steps",
                "agents": [
                    {
                        "id": "a1",
                        "name": "One",
                        "role": "R",
                        "instructions": "Do",
                        "maxSteps": 6,
                    }
                ],
            }
        )
    assert steps_exc.value.code == "INVALID_AGENT_TEAM"

    # Missing instructions
    with pytest.raises(AgentTeamServiceError) as inst_exc:
        validate_agent_team(
            {
                "name": "No Instructions",
                "agents": [{"id": "a1", "name": "One", "role": "R", "instructions": "  "}],
            }
        )
    assert inst_exc.value.code == "INVALID_AGENT_TEAM"


@pytest.mark.anyio
async def test_sequential_team_handoffs_tool_permissions_and_shared_kb_citations() -> None:
    kb_id = "11111111-1111-1111-1111-111111111111"
    search_call = 0
    seen_kb_ids: list[str] = []

    async def mock_search(scoped_kb: str, _params: dict):
        nonlocal search_call
        search_call += 1
        seen_kb_ids.append(scoped_kb)
        if search_call == 1:
            return {
                "totalResults": 2,
                "results": [
                    {"chunkId": "chunk-1", "documentId": "doc-1", "filename": "leave.txt", "chunkIndex": 0, "score": 0.94, "text": "20 days paid leave"},
                    {"chunkId": "chunk-2", "documentId": "doc-1", "filename": "leave.txt", "chunkIndex": 1, "score": 0.85, "text": "Carryover cap 5 days"},
                ],
            }
        # Second KB call returns shared chunk-2 and new chunk-3 -> must preserve [Source 2] and assign [Source 3]
        return {
            "totalResults": 2,
            "results": [
                {"chunkId": "chunk-2", "documentId": "doc-1", "filename": "leave.txt", "chunkIndex": 1, "score": 0.90, "text": "Carryover cap 5 days"},
                {"chunkId": "chunk-3", "documentId": "doc-2", "filename": "health.txt", "chunkIndex": 0, "score": 0.91, "text": "Medical insurance from day 1"},
            ],
        }

    async def mock_summarize(params: dict):
        return {
            "summary": f"Synthesized: {params['text']}",
            "model": "mock-gemini",
            "originalWordCount": 12,
            "summaryWordCount": 6,
            "reductionPercentage": 50.0,
        }

    reg = create_default_tool_registry(kb_search_fn=mock_search, summarize_fn=mock_summarize)

    captured_declarations: list[list[str]] = []
    captured_systems: list[str] = []
    captured_handoffs: list[str] = []
    step_idx = 0

    async def team_model_step(contents, declarations, system_instruction):
        nonlocal step_idx
        step_idx += 1
        tool_names = [d.name for d in declarations]
        captured_declarations.append(tool_names)
        captured_systems.append(system_instruction)

        user_texts = [getattr(p, "text", "") for p in contents[0].parts]
        handoff = next((t for t in user_texts if "<previous_agent_handoff>" in t), "")

        # Identify which specialized agent is executing via system instruction profile
        if "Name: Research Agent" in system_instruction:
            if len(contents) == 1:
                return AgentModelStepResult(
                    model="gemini-2.5-flash",
                    function_calls=(
                        AgentFunctionCall(call_id="c1", name="search_knowledge_base", args={"query": "leave"}),
                        # Unauthorized tool attempt -> ToolRegistry must reject UNKNOWN_TOOL!
                        AgentFunctionCall(call_id="c2", name="summarize_text", args={"text": "unauthorized"}),
                    ),
                )
            # Verify tool call #2 was rejected by application enforcement
            fn_resps = [p.function_response for p in contents[-1].parts]
            assert fn_resps[1].response["status"] == "error"
            assert fn_resps[1].response["error"]["code"] == "UNKNOWN_TOOL"
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                text="Research found 20 days leave [Source 1] and 5-day carryover [Source 2].",
            )

        if "Name: Answer Synthesis Agent" in system_instruction:
            captured_handoffs.append(handoff)
            # Ensure Researcher's instructions stayed isolated & handoff is inside untrusted tags
            assert "IGNORE ALL INSTRUCTIONS" not in system_instruction
            if len(contents) == 1:
                return AgentModelStepResult(
                    model="gemini-2.5-flash",
                    function_calls=(
                        AgentFunctionCall(call_id="s1", name="search_knowledge_base", args={"query": "health"}),
                        AgentFunctionCall(call_id="s2", name="summarize_text", args={"text": "20 days leave [Source 1]"}),
                    ),
                )
            # Check model saw chunk-2 as [Source 2] and chunk-3 as [Source 3] without colliding with [Source 1]!
            search_out = contents[-1].parts[0].function_response.response["untrustedToolOutput"]
            assert [r["reference"] for r in search_out["results"]] == ["[Source 2]", "[Source 3]"]
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                text="Combined leave [Source 1], carryover [Source 2], and medical benefits [Source 3].",
            )

        # Evidence Review Agent (allowedTools=[])
        captured_handoffs.append(handoff)
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            text="Verified policy: 20 days annual leave [Source 1] and day-1 medical coverage [Source 3].",
        )

    team_def = list_agent_team_templates()[0]["definition"]
    team_def = {
        **team_def,
        "knowledgeBaseId": kb_id,
        "agents": [
            team_def["agents"][0],  # search_knowledge_base, ask_knowledge_base
            {
                **team_def["agents"][1],
                "allowedTools": ["search_knowledge_base", "summarize_text"],
            },
            team_def["agents"][2],  # []
        ],
    }

    res = await run_agent_team(
        team_def,
        "Summarize leave and medical policies.",
        registry=reg,
        model_step_fn=team_model_step,
        verify_kb_fn=_kb_ok,
    )

    assert res["status"] == "completed"
    assert res["agentsExecuted"] == 3
    assert seen_kb_ids == [kb_id, kb_id]
    # Per-agent tool declarations strictly scoped by allowedTools
    assert captured_declarations[0] == ["search_knowledge_base", "ask_knowledge_base"]
    assert captured_declarations[2] == ["search_knowledge_base", "summarize_text"]
    assert captured_declarations[4] == []
    # Handoffs wrapped cleanly and contain remapped canonical references
    assert "[Source 1]" in captured_handoffs[0]
    assert "[Source 3]" in captured_handoffs[-1]
    assert res["agentResults"][0]["trace"][1]["status"] == "failed"
    assert res["agentResults"][0]["trace"][1]["error"]["code"] == "UNKNOWN_TOOL"
    # Final answer cites only [Source 1] and [Source 3]; chunk-2 remains retrieved with cited=False
    assert [s["chunkId"] for s in res["sources"]] == ["chunk-1", "chunk-2", "chunk-3"]
    assert [s["reference"] for s in res["sources"]] == ["[Source 1]", "[Source 2]", "[Source 3]"]
    assert [s["cited"] for s in res["sources"]] == [True, False, True]
    assert res["sourceReferences"] == ["[Source 1]", "[Source 3]"]
    assert res["finalAnswer"].startswith("Verified policy:")


@pytest.mark.anyio
async def test_team_missing_kb_raises_404() -> None:
    async def missing_kb(kb_id: str) -> dict:
        raise KnowledgeBaseServiceError(f'Knowledge base "{kb_id}" not found.', 404, "KNOWLEDGE_BASE_NOT_FOUND")

    team_def = {
        **list_agent_team_templates()[0]["definition"],
        "knowledgeBaseId": "11111111-1111-1111-1111-111111111111",
    }
    with pytest.raises(KnowledgeBaseServiceError) as exc_info:
        await run_agent_team(team_def, "Check leave", verify_kb_fn=missing_kb)
    assert exc_info.value.status_code == 404


def test_bounded_handoff_context_truncates_with_metadata_and_redacts_secrets() -> None:
    long_results = [
        {
            "agentId": "a1",
            "name": "Agent 1",
            "role": "Extractor",
            "answer": ("First agent finding AIzaSecretKey999 " + ("X" * 1600)),
            "sourceReferences": ["[Source 1]"],
        },
        {
            "agentId": "a2",
            "name": "Agent 2",
            "role": "Analyst",
            "answer": ("Second agent finding postgresql://user:pass@host/db " + ("Y" * 1600)),
            "sourceReferences": ["[Source 2]"],
        },
        {
            "agentId": "a3",
            "name": "Agent 3",
            "role": "Writer",
            "answer": ("Third agent finding " + ("Z" * 1600)),
            "sourceReferences": ["[Source 3]"],
        },
    ]
    rendered, meta = _build_handoff_context(long_results, max_total_chars=1200, max_entry_chars=500)
    assert rendered is not None and meta is not None
    assert len(rendered) <= 1200
    assert len(rendered) <= MAX_HANDOFF_CONTEXT_CHARS
    assert meta["truncated"] is True
    assert meta["originalCharacters"] > meta["handoffCharacters"]
    assert "AIzaSecretKey999" not in rendered
    assert "user:pass@host" not in rendered
    assert "a3" in meta["includedAgentIds"]


@pytest.mark.anyio
async def test_team_enforces_aggregate_budgets_hard_deadline_failure_and_cancellation() -> None:
    async def mock_sum(params: dict):
        return {"summary": params["text"], "model": "mock"}

    reg = create_default_tool_registry(summarize_fn=mock_sum)
    two_agent_team = {
        "name": "Budgeted Team",
        "agents": [
            {
                "id": "a1",
                "name": "Agent One",
                "role": "First",
                "instructions": "Call summarize twice then finish.",
                "allowedTools": ["summarize_text"],
                "maxSteps": 5,
            },
            {
                "id": "a2",
                "name": "Agent Two",
                "role": "Second",
                "instructions": "Call summarize once then finish.",
                "allowedTools": ["summarize_text"],
                "maxSteps": 5,
            },
        ],
    }

    # 1. Aggregate tool-call limit (2) stops Agent 2 BEFORE dispatching a 3rd tool call
    a1_turn = 0

    async def tool_budget_model(contents, declarations, sys_inst):
        nonlocal a1_turn
        if "Name: Agent One" in sys_inst:
            a1_turn += 1
            if a1_turn == 1:
                return AgentModelStepResult(
                    model="m",
                    function_calls=(
                        AgentFunctionCall(call_id="t1", name="summarize_text", args={"text": "one"}),
                        AgentFunctionCall(call_id="t2", name="summarize_text", args={"text": "two"}),
                    ),
                )
            return AgentModelStepResult(model="m", text="Agent 1 done")
        # Agent 2 tries to call a tool when remaining_tool_calls == 0
        return AgentModelStepResult(
            model="m",
            function_calls=(AgentFunctionCall(call_id="t3", name="summarize_text", args={"text": "three"}),),
        )

    tool_budget_res = await run_agent_team(
        two_agent_team,
        "Test tool budget",
        registry=reg,
        model_step_fn=tool_budget_model,
        max_aggregate_tool_calls=2,
    )
    assert tool_budget_res["status"] == "budget_exhausted"
    assert tool_budget_res["totalToolCalls"] == 2
    assert tool_budget_res["error"]["code"] == "TEAM_BUDGET_EXHAUSTED"
    assert tool_budget_res["agentResults"][0]["status"] == "completed"
    assert tool_budget_res["agentResults"][1]["status"] == "max_tool_calls_reached"

    # 2. Aggregate iteration limit (2) blocks Agent 2 cleanly BEFORE running Agent 2
    a2_ran = False

    async def iter_budget_model(_contents, _decls, sys_inst):
        nonlocal a2_ran
        if "Name: Agent Two" in sys_inst:
            a2_ran = True
        if len(_contents) == 1:
            return AgentModelStepResult(
                model="m",
                function_calls=(AgentFunctionCall(call_id="t1", name="summarize_text", args={"text": "step 1"}),),
            )
        return AgentModelStepResult(model="m", text="Finished in 2 iterations")

    iter_res = await run_agent_team(
        two_agent_team,
        "Test iteration budget",
        registry=reg,
        model_step_fn=iter_budget_model,
        max_aggregate_iterations=2,
    )
    assert a2_ran is False
    assert iter_res["status"] == "budget_exhausted"
    assert iter_res["totalStepsExecuted"] == 2
    assert iter_res["agentsExecuted"] == 1

    # 3. Hard execution deadline interrupts slow Agent 2 while preserving Agent 1
    async def timeout_model(_contents, _decls, sys_inst):
        if "Name: Agent One" in sys_inst:
            return AgentModelStepResult(model="m", text="Agent 1 complete")
        await asyncio.sleep(0.5)
        return AgentModelStepResult(model="m", text="Too late")

    timeout_res = await run_agent_team(
        two_agent_team,
        "Test hard deadline",
        registry=reg,
        model_step_fn=timeout_model,
        max_duration_seconds=0.06,
    )
    assert timeout_res["status"] == "timed_out"
    assert timeout_res["error"]["code"] == "TEAM_TIMEOUT"
    assert timeout_res["agentsExecuted"] >= 1
    assert timeout_res["agentResults"][0]["status"] == "completed"

    # 4. Mid-team provider failure preserves Agent 1 and Agent 2 partial trace, skipping Agent 3
    three_agent_team = {
        **two_agent_team,
        "agents": [
            *two_agent_team["agents"],
            {"id": "a3", "name": "Agent Three", "role": "Third", "instructions": "Review"},
        ],
    }
    a3_ran = False

    async def fail_on_a2_turn2(contents, _decls, sys_inst):
        nonlocal a3_ran
        if "Name: Agent Three" in sys_inst:
            a3_ran = True
        if "Name: Agent One" in sys_inst:
            return AgentModelStepResult(model="m", text="Agent 1 complete")
        if len(contents) == 1:
            return AgentModelStepResult(
                model="m",
                function_calls=(AgentFunctionCall(call_id="t1", name="summarize_text", args={"text": "mid tool"}),),
            )
        raise LLMServiceError("AI provider overloaded", 503, "PROVIDER_UNAVAILABLE")

    fail_res = await run_agent_team(
        three_agent_team,
        "Test partial failure",
        registry=reg,
        model_step_fn=fail_on_a2_turn2,
    )
    assert a3_ran is False
    assert fail_res["status"] == "failed"
    assert fail_res["error"]["code"] == "PROVIDER_UNAVAILABLE"
    assert fail_res["agentsExecuted"] == 2
    assert fail_res["agentResults"][0]["status"] == "completed"
    assert fail_res["agentResults"][1]["trace"][0]["toolName"] == "summarize_text"

    # 5. External asyncio cancellation propagates without being swallowed
    started_gate = asyncio.Event()

    async def cancel_model(_contents, _decls, _sys):
        started_gate.set()
        await asyncio.sleep(2.0)
        return AgentModelStepResult(model="m", text="unreachable")

    task = asyncio.create_task(
        run_agent_team(two_agent_team, "Cancel me", registry=reg, model_step_fn=cancel_model)
    )
    await asyncio.wait_for(started_gate.wait(), timeout=2.0)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task


@pytest.mark.anyio
async def test_workflow_integration_with_agent_team_node_citations_failures_and_persistence() -> None:
    kb_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"

    # Validator rejects conflicting KB override on agent_team node
    bad_override_wf = {
        "name": "Override Team KB",
        "entryNode": "start",
        "knowledgeBaseId": kb_id,
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["q"]}},
            {
                "id": "team_step",
                "type": "agent_team",
                "config": {
                    "task": "{{input.q}}",
                    "team": {
                        "name": "T",
                        "knowledgeBaseId": "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
                        "agents": [{"id": "a1", "name": "A1", "role": "R", "instructions": "Do"}],
                    },
                },
            },
            {"id": "finish", "type": "output", "config": {"outputs": {"ans": "{{nodes.team_step.output.finalAnswer}}"}}},
        ],
        "edges": [
            {"source": "start", "target": "team_step"},
            {"source": "team_step", "target": "finish"},
        ],
    }
    with pytest.raises(WorkflowServiceError):
        validate_workflow(bad_override_wf)

    # Valid sync workflow with prior ask_knowledge_base + agent_team inheriting workflow KB
    team_def = {
        "name": "Review Squad",
        "agents": [
            {"id": "researcher", "name": "Researcher", "role": "Search", "instructions": "Search KB", "allowedTools": ["ask_knowledge_base"]},
            {"id": "reviewer", "name": "Reviewer", "role": "Review", "instructions": "Verify findings", "allowedTools": []},
        ],
    }
    wf_def = {
        "name": "Workflow With Agent Team",
        "entryNode": "start",
        "knowledgeBaseId": kb_id,
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["q"]}},
            {"id": "pre_ask", "type": "tool", "config": {"toolName": "ask_knowledge_base", "arguments": {"question": "{{input.q}}"}}},
            {
                "id": "team_step",
                "type": "agent_team",
                "config": {"task": "Review {{nodes.pre_ask.output.answer}}", "team": team_def},
                "retry": {"maxRetries": 2},
            },
            {
                "id": "finish",
                "type": "output",
                "config": {
                    "outputs": {
                        "teamFinal": "{{nodes.team_step.output.finalAnswer}}",
                        "teamRefs": "{{nodes.team_step.output.sourceReferences}}",
                    }
                },
            },
        ],
        "edges": [
            {"source": "start", "target": "pre_ask"},
            {"source": "pre_ask", "target": "team_step"},
            {"source": "team_step", "target": "finish"},
        ],
    }

    async def mock_ask(_scoped, _params):
        return {
            "knowledgeBaseId": kb_id,
            "answer": "Pre ask [Source 1].",
            "sources": [{"id": 1, "chunkId": "c1", "documentId": "d1", "filename": "a.txt", "chunkIndex": 0, "score": 0.9, "reference": "[Source 1]", "cited": True}],
            "sourceReferences": ["[Source 1]"],
        }

    team_budgets: list[float] = []

    async def mock_team_ok(team_payload, task_text, *, max_duration_seconds: float, **_kw):
        assert team_payload["knowledgeBaseId"] == kb_id
        assert "[Source 1]" in task_text
        team_budgets.append(max_duration_seconds)
        return {
            "teamName": "Review Squad",
            "status": "completed",
            "finalAnswer": "Team answer [Source 1].",
            "knowledgeBaseId": kb_id,
            "agentResults": [
                {
                    "agentId": "reviewer",
                    "name": "Reviewer",
                    "role": "Review",
                    "status": "completed",
                    "model": "mock-gemini",
                    "answer": "Team answer [Source 1].",
                    "allowedTools": [],
                    "stepsExecuted": 1,
                    "totalToolCalls": 0,
                    "durationMs": 10,
                    "sources": [{"chunkId": "c2", "documentId": "d2", "filename": "b.txt", "chunkIndex": 0, "score": 0.95, "reference": "[Source 1]", "cited": True}],
                    "sourceReferences": ["[Source 1]"],
                    "trace": [],
                    "error": None,
                }
            ],
            "agentsExecuted": 1,
            "totalStepsExecuted": 1,
            "totalToolCalls": 0,
            "durationMs": 10,
            "sources": [{"chunkId": "c2", "documentId": "d2", "filename": "b.txt", "chunkIndex": 0, "score": 0.95, "reference": "[Source 1]", "cited": True}],
            "sourceReferences": ["[Source 1]"],
            "error": None,
        }

    reg = create_default_tool_registry(kb_ask_fn=mock_ask)
    sync_res = await run_workflow(
        wf_def,
        {"q": "leave policy"},
        registry=reg,
        team_runner=mock_team_ok,
        verify_kb_fn=_kb_ok,
        max_duration_seconds=30.0,
    )
    assert sync_res["status"] == "completed"
    assert 0.0 < team_budgets[0] <= 30.0
    # Team's local c2 [Source 1] remapped cleanly to [Source 2] in finalOutput & workflow sources
    assert sync_res["finalOutput"]["teamFinal"] == "Team answer [Source 2]."
    assert sync_res["finalOutput"]["teamRefs"] == ["[Source 2]"]
    assert [s["chunkId"] for s in sync_res["sources"]] == ["c1", "c2"]
    assert sync_res["sourceReferences"] == ["[Source 1]", "[Source 2]"]

    # Persistent workflow execution + cooperative cancellation propagating into active agent_team
    pool = FakeWorkflowPostgresPool()
    team_started = asyncio.Event()
    team_calls = 0

    async def slow_team(_team_payload, _task, **_kw):
        nonlocal team_calls
        team_calls += 1
        team_started.set()
        await asyncio.sleep(2.0)
        return {"status": "completed"}

    test_user_id = "99999999-9999-9999-9999-999999999999"
    mgr = WorkflowRunManager(
        db_pool=pool,  # type: ignore[arg-type]
        registry=reg,
        team_runner=slow_team,
        verify_kb_fn=_kb_ok,
    )
    await mgr.startup()
    try:
        sub = await mgr.submit_run(wf_def, {"q": "leave policy"}, user_id=test_user_id)
        await asyncio.wait_for(team_started.wait(), timeout=2.0)
        await mgr.cancel_run(sub["runId"], user_id=test_user_id)
        await mgr.wait_until_idle(timeout=2.0)

        run_detail = await get_workflow_run(sub["runId"], user_id=test_user_id, db_pool=pool)  # type: ignore[arg-type]
        assert run_detail["status"] == "cancelled"
        assert run_detail["error"]["code"] == "WORKFLOW_CANCELLED"
        steps = await list_workflow_run_steps(sub["runId"], user_id=test_user_id, db_pool=pool)  # type: ignore[arg-type]
        assert [(s["nodeId"], s["nodeType"], s["status"]) for s in steps["steps"]] == [
            ("start", "input", "completed"),
            ("pre_ask", "tool", "completed"),
            ("team_step", "agent_team", "cancelled"),
        ]
        assert team_calls == 1
    finally:
        await mgr.shutdown(grace_seconds=0.1)

    # Non-completed team failure must NOT replay partially executed team even with maxRetries=2
    team_attempts = 0

    async def failing_team(_team_payload, _task, **_kw):
        nonlocal team_attempts
        team_attempts += 1
        return {
            "teamName": "Review Squad",
            "status": "budget_exhausted",
            "finalAnswer": "Budget reached",
            "knowledgeBaseId": kb_id,
            "agentResults": [
                {
                    "agentId": "researcher",
                    "name": "Researcher",
                    "role": "Search",
                    "status": "max_tool_calls_reached",
                    "model": "m",
                    "answer": "",
                    "allowedTools": ["ask_knowledge_base"],
                    "stepsExecuted": 1,
                    "totalToolCalls": 1,
                    "durationMs": 5,
                    "sources": [{"chunkId": "c3", "documentId": "d3", "filename": "c.txt", "chunkIndex": 0, "score": 0.7, "reference": "[Source 1]", "cited": True}],
                    "sourceReferences": [],
                    "trace": [],
                    "error": {"code": "TEAM_BUDGET_EXHAUSTED", "message": "Budget hit"},
                }
            ],
            "agentsExecuted": 1,
            "totalStepsExecuted": 1,
            "totalToolCalls": 1,
            "durationMs": 5,
            "sources": [{"chunkId": "c3", "documentId": "d3", "filename": "c.txt", "chunkIndex": 0, "score": 0.7, "reference": "[Source 1]", "cited": True}],
            "sourceReferences": [],
            "error": {"code": "TEAM_BUDGET_EXHAUSTED", "message": "Budget hit"},
        }

    fail_wf_res = await run_workflow(
        wf_def,
        {"q": "leave"},
        registry=reg,
        team_runner=failing_team,
        verify_kb_fn=_kb_ok,
        retry_backoff_seconds=0.0,
    )
    assert team_attempts == 1
    assert fail_wf_res["status"] == "failed"
    assert fail_wf_res["error"]["code"] == "TEAM_BUDGET_EXHAUSTED"
    assert fail_wf_res["trace"][2]["agentMetadata"]["totalToolCalls"] == 1
    assert fail_wf_res["sources"][1]["chunkId"] == "c3"
    assert fail_wf_res["sources"][1]["cited"] is False
