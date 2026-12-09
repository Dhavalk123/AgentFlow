from types import SimpleNamespace
from google.genai import errors as genai_errors
import pytest
from app.ai_core.agent_service import (
    AgentFunctionCall,
    AgentModelStepResult,
    _default_gemini_step,
    run_agent,
)
from app.ai_core.builtin_tools import create_default_tool_registry
from app.ai_core.errors import (
    AgentServiceError,
    KnowledgeBaseServiceError,
    LLMServiceError,
)


def _kb_verifier_ok(expected_id: str):
    async def verify(kb_id: str):
        assert kb_id == expected_id
        return {"id": kb_id, "name": "Test KB"}

    return verify


@pytest.mark.anyio
async def test_agent_direct_response_without_tool_calls() -> None:
    seen_tool_names: list[str] = []

    async def model_step(_contents, declarations, system_instruction):
        seen_tool_names.extend([d.name for d in declarations])
        assert "untrusted data" in system_instruction.lower()
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            text="FastAPI is a modern Python web framework.",
        )

    result = await run_agent(
        {"task": "What is FastAPI?"},
        model_step_fn=model_step,
    )

    assert result["status"] == "completed"
    assert result["answer"] == "FastAPI is a modern Python web framework."
    assert result["totalToolCalls"] == 0
    assert result["stepsExecuted"] == 1
    assert result["trace"] == []
    assert result["knowledgeBaseId"] is None
    # Knowledge base tools must NOT be exposed when knowledgeBaseId is absent.
    assert seen_tool_names == ["summarize_text", "extract_structured_data"]


@pytest.mark.anyio
async def test_agent_single_tool_execution_and_trace_sanitization() -> None:
    async def mock_summarize(params):
        return {
            "summary": "Brief leave summary.",
            "model": "gemini-2.5-flash",
            "originalWordCount": 25,
            "summaryWordCount": 3,
            "reductionPercentage": 88.0,
        }

    registry = create_default_tool_registry(summarize_fn=mock_summarize)
    turns = 0

    async def model_step(contents, _declarations, _sys):
        nonlocal turns
        turns += 1
        if turns == 1:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(
                    AgentFunctionCall(
                        call_id="call_1",
                        name="summarize_text",
                        args={
                            "text": "A" * 500,
                            "length": "short",
                        },
                    ),
                ),
            )
        # Ensure tool output was sent back to Gemini wrapped safely.
        assert len(contents) == 3
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            text="Here is the summary: Brief leave summary.",
        )

    result = await run_agent(
        {"task": "Summarize this long policy text."},
        registry=registry,
        model_step_fn=model_step,
    )

    assert result["status"] == "completed"
    assert result["totalToolCalls"] == 1
    assert result["stepsExecuted"] == 2
    assert len(result["trace"]) == 1
    step = result["trace"][0]
    assert step["step"] == 1
    assert step["iteration"] == 1
    assert step["toolName"] == "summarize_text"
    assert step["status"] == "completed"
    assert len(step["arguments"]["text"]) <= 300
    assert "Brief leave summary." in step["resultSummary"]
    assert step["error"] is None


@pytest.mark.anyio
async def test_agent_multi_tool_kb_execution_preserves_sources_and_scope() -> None:
    kb_id = "11111111-1111-1111-1111-111111111111"
    used_kb_ids: list[str] = []

    async def mock_search(scoped_kb_id, params):
        used_kb_ids.append(scoped_kb_id)
        return {
            "knowledgeBaseId": scoped_kb_id,
            "query": params["query"],
            "totalResults": 1,
            "results": [
                {
                    "chunkId": "chunk-1",
                    "documentId": "doc-1",
                    "filename": "hr_policy.pdf",
                    "chunkIndex": 0,
                    "text": "Full-time employees accrue 20 days of annual leave per year.",
                    "score": 0.94,
                    "reference": "[Source 1]",
                }
            ],
        }

    async def mock_summarize(params):
        return {
            "summary": "20 days annual leave per year.",
            "model": "gemini-2.5-flash",
            "originalWordCount": 10,
            "summaryWordCount": 5,
            "reductionPercentage": 50.0,
        }

    registry = create_default_tool_registry(
        kb_search_fn=mock_search,
        summarize_fn=mock_summarize,
    )
    seen_tools: list[str] = []
    turn = 0

    async def model_step(_contents, declarations, _sys):
        nonlocal turn
        turn += 1
        if turn == 1:
            seen_tools.extend([d.name for d in declarations])
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(
                    AgentFunctionCall(
                        call_id="c1",
                        name="search_knowledge_base",
                        args={"query": "annual leave policy", "topK": 3},
                    ),
                ),
            )
        if turn == 2:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(
                    AgentFunctionCall(
                        call_id="c2",
                        name="summarize_text",
                        args={"text": "Full-time employees accrue 20 days of annual leave per year.", "length": "short"},
                    ),
                ),
            )
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            text="Employees receive 20 days of annual leave [Source 1] (hr_policy.pdf).",
        )

    result = await run_agent(
        {"task": "Find the annual leave policy and summarize it.", "knowledgeBaseId": kb_id},
        registry=registry,
        model_step_fn=model_step,
        verify_kb_fn=_kb_verifier_ok(kb_id),
    )

    assert "search_knowledge_base" in seen_tools
    assert "ask_knowledge_base" in seen_tools
    assert used_kb_ids == [kb_id]
    assert result["status"] == "completed"
    assert result["knowledgeBaseId"] == kb_id
    assert result["totalToolCalls"] == 2
    assert [t["toolName"] for t in result["trace"]] == [
        "search_knowledge_base",
        "summarize_text",
    ]
    assert result["sourceReferences"] == ["[Source 1]"]
    assert len(result["sources"]) == 1
    assert result["sources"][0]["filename"] == "hr_policy.pdf"


@pytest.mark.anyio
async def test_agent_handles_unknown_tool_invalid_args_and_tool_failures() -> None:
    async def failing_summarize(_params):
        raise RuntimeError("sensitive internal connection detail postgres://user:pass@host")

    registry = create_default_tool_registry(summarize_fn=failing_summarize)
    turn = 0

    async def model_step(contents, _declarations, _sys):
        nonlocal turn
        turn += 1
        if turn == 1:
            # Unknown tool + invalid args + failing tool in one round
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(
                    AgentFunctionCall(call_id="c1", name="execute_sql", args={"sql": "DROP TABLE"}),
                    AgentFunctionCall(call_id="c2", name="extract_structured_data", args={"text": ""}),
                    AgentFunctionCall(call_id="c3", name="summarize_text", args={"text": "Valid text."}),
                ),
            )
        # Model recovers after observing tool errors cleanly.
        assert len(contents) == 3
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            text="Unable to run those tools due to validation and execution errors.",
        )

    result = await run_agent(
        {"task": "Run checks."},
        registry=registry,
        model_step_fn=model_step,
    )

    assert result["status"] == "completed"
    assert result["totalToolCalls"] == 3
    assert [step["error"]["code"] for step in result["trace"]] == [
        "UNKNOWN_TOOL",
        "INVALID_TOOL_ARGUMENTS",
        "TOOL_EXECUTION_ERROR",
    ]
    # Ensure internal exception messages/credentials are never leaked in trace errors.
    assert "postgres://" not in result["trace"][2]["error"]["message"]


@pytest.mark.anyio
async def test_agent_enforces_max_steps_max_tool_calls_and_timeout() -> None:
    async def infinite_tool_model(_contents, _declarations, _sys):
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            function_calls=(
                AgentFunctionCall(call_id="c1", name="summarize_text", args={"text": "Loop text."}),
            ),
        )

    async def ok_summarize(_params):
        return {"summary": "Loop.", "model": "gemini-2.5-flash", "reductionPercentage": 10.0}

    registry = create_default_tool_registry(summarize_fn=ok_summarize)

    steps_res = await run_agent(
        {"task": "Keep looping.", "maxSteps": 2},
        registry=registry,
        model_step_fn=infinite_tool_model,
    )
    assert steps_res["status"] == "max_steps_reached"
    assert steps_res["stepsExecuted"] == 2
    assert steps_res["totalToolCalls"] == 2

    async def multi_call_model(_contents, _declarations, _sys):
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            function_calls=(
                AgentFunctionCall(call_id="1", name="summarize_text", args={"text": "One."}),
                AgentFunctionCall(call_id="2", name="summarize_text", args={"text": "Two."}),
                AgentFunctionCall(call_id="3", name="summarize_text", args={"text": "Three."}),
            ),
        )

    calls_res = await run_agent(
        {"task": "Too many calls.", "maxSteps": 5},
        registry=registry,
        model_step_fn=multi_call_model,
        max_total_tool_calls=2,
    )
    assert calls_res["status"] == "max_tool_calls_reached"
    assert calls_res["totalToolCalls"] == 2

    timeout_res = await run_agent(
        {"task": "Expire immediately."},
        registry=registry,
        model_step_fn=infinite_tool_model,
        max_duration_seconds=0.0,
    )
    assert timeout_res["status"] == "timed_out"


@pytest.mark.anyio
async def test_agent_propagates_provider_failures_empty_responses_and_missing_kb() -> None:
    async def missing_kb(_kb_id: str):
        raise KnowledgeBaseServiceError("Knowledge base not found.", 404, "KNOWLEDGE_BASE_NOT_FOUND")

    with pytest.raises(KnowledgeBaseServiceError) as kb_err:
        await run_agent(
            {"task": "Search KB", "knowledgeBaseId": "11111111-1111-1111-1111-111111111111"},
            verify_kb_fn=missing_kb,
        )
    assert kb_err.value.status_code == 404

    async def provider_down(_contents, _declarations, _sys):
        raise LLMServiceError("AI provider unavailable.", 503, "PROVIDER_UNAVAILABLE")

    with pytest.raises(LLMServiceError) as prov_err:
        await run_agent({"task": "Hello"}, model_step_fn=provider_down)
    assert prov_err.value.status_code == 503
    assert prov_err.value.code == "PROVIDER_UNAVAILABLE"

    async def empty_answer(_contents, _declarations, _sys):
        return AgentModelStepResult(model="gemini-2.5-flash", text="   ")

    with pytest.raises(LLMServiceError) as empty_err:
        await run_agent({"task": "Hello"}, model_step_fn=empty_answer)
    assert empty_err.value.status_code == 502
    assert empty_err.value.code == "PROVIDER_ERROR"

    with pytest.raises(AgentServiceError) as bad_task:
        await run_agent({"task": "  "})
    assert bad_task.value.status_code == 400
    assert bad_task.value.code == "INVALID_AGENT_INPUT"


@pytest.mark.anyio
async def test_default_gemini_step_configures_explicit_afc_disable_and_maps_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GOOGLE_GENERATIVE_AI_API_KEY", "test-key")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-2.5-flash")

    captured: dict = {}
    closed = False

    class FakeModels:
        async def generate_content(self, *, model, contents, config):
            captured["model"] = model
            captured["contents"] = contents
            captured["config"] = config
            return SimpleNamespace(
                function_calls=[
                    SimpleNamespace(id="fc-1", name="summarize_text", args={"text": "abc"})
                ],
                candidates=[SimpleNamespace(content="model-content")],
                text=None,
            )

    class FakeAio:
        models = FakeModels()

        async def aclose(self):
            nonlocal closed
            closed = True

    monkeypatch.setattr(
        "app.ai_core.agent_service.genai.Client",
        lambda **_kwargs: SimpleNamespace(aio=FakeAio()),
    )

    from app.ai_core.builtin_tools import default_tool_registry

    decls = default_tool_registry.to_gemini_declarations(include_kb_tools=False)
    step = await _default_gemini_step(["prompt"], decls, "sys")

    assert closed is True
    assert captured["config"].automatic_function_calling.disable is True
    assert step.function_calls[0].name == "summarize_text"
    assert step.function_calls[0].args == {"text": "abc"}

    # Verify provider APIError mapping inside _default_gemini_step
    class FailingModels:
        async def generate_content(self, **_kwargs):
            raise genai_errors.ClientError(429, {"error": {"message": "Rate limit"}}, None)

    monkeypatch.setattr(
        "app.ai_core.agent_service.genai.Client",
        lambda **_kwargs: SimpleNamespace(aio=SimpleNamespace(models=FailingModels())),
    )
    with pytest.raises(LLMServiceError) as rate_err:
        await _default_gemini_step(["prompt"], decls, "sys")
    assert rate_err.value.status_code == 429
    assert rate_err.value.code == "RATE_LIMIT"


@pytest.mark.anyio
async def test_agent_interrupts_hanging_model_and_tool_awaits_and_shares_overall_budget() -> None:
    import asyncio
    from app.ai_core.tool_registry import ToolDefinition, ToolRegistry

    # 1. Hanging model await interrupted by short overall deadline
    async def hanging_model(_contents, _declarations, _sys):
        await asyncio.sleep(0.5)
        return AgentModelStepResult(model="gemini-2.5-flash", text="Too late")

    res_model_timeout = await run_agent(
        {"task": "Hang on model"},
        model_step_fn=hanging_model,
        max_duration_seconds=0.05,
    )
    assert res_model_timeout["status"] == "timed_out"
    assert res_model_timeout["trace"] == []

    # 2. Tool 1 completes, then hanging tool 2 interrupted & marked timed_out cleanly
    async def slow_tool_fn(_args, _ctx):
        await asyncio.sleep(0.5)
        return {"summary": "never completed"}

    async def fast_search_fn(_args, _ctx):
        return {
            "totalResults": 1,
            "results": [
                {
                    "chunkId": "c1",
                    "documentId": "d1",
                    "filename": "policy.txt",
                    "chunkIndex": 0,
                    "score": 0.9,
                    "reference": "[Source 1]",
                }
            ],
        }

    reg = ToolRegistry()
    reg.register(
        ToolDefinition(
            name="search_knowledge_base",
            description="Fast search",
            input_schema={"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]},
            handler=fast_search_fn,
            requires_knowledge_base=True,
        )
    )
    reg.register(
        ToolDefinition(
            name="summarize_text",
            description="Slow tool",
            input_schema={"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]},
            handler=slow_tool_fn,
        )
    )

    turn = 0

    async def two_step_model(_contents, _declarations, _sys):
        nonlocal turn
        turn += 1
        if turn == 1:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(
                    AgentFunctionCall(call_id="c1", name="search_knowledge_base", args={"query": "leave"}),
                ),
            )
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            function_calls=(
                AgentFunctionCall(call_id="c2", name="summarize_text", args={"text": "leave text"}),
            ),
        )

    res_tool_timeout = await run_agent(
        {"task": "Search then slow summarize", "knowledgeBaseId": "11111111-1111-1111-1111-111111111111"},
        registry=reg,
        model_step_fn=two_step_model,
        verify_kb_fn=_kb_verifier_ok("11111111-1111-1111-1111-111111111111"),
        max_duration_seconds=0.06,
    )
    assert res_tool_timeout["status"] == "timed_out"
    assert res_tool_timeout["stepsExecuted"] == 2
    assert res_tool_timeout["totalToolCalls"] == 2
    assert len(res_tool_timeout["trace"]) == 2
    assert res_tool_timeout["trace"][0]["status"] == "completed"
    assert res_tool_timeout["trace"][1]["status"] == "timed_out"
    assert res_tool_timeout["trace"][1]["error"]["code"] == "AGENT_TIMEOUT"
    assert res_tool_timeout["sources"][0]["filename"] == "policy.txt"
    assert res_tool_timeout["sources"][0]["cited"] is False
    assert res_tool_timeout["sourceReferences"] == []

    # 3. Multiple fast-enough-individually steps share ONE overall budget (2 x 0.04s > 0.06s)
    async def shared_budget_tool(_args, _ctx):
        await asyncio.sleep(0.04)
        return {"summary": "ok"}

    budget_reg = ToolRegistry()
    budget_reg.register(
        ToolDefinition(
            name="summarize_text",
            description="Delay 40ms",
            input_schema={"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]},
            handler=shared_budget_tool,
        )
    )

    async def three_turns_model(_contents, _declarations, _sys):
        await asyncio.sleep(0.025)
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            function_calls=(AgentFunctionCall(call_id="x", name="summarize_text", args={"text": "abc"}),),
        )

    shared_res = await run_agent(
        {"task": "Share one budget", "maxSteps": 5},
        registry=budget_reg,
        model_step_fn=three_turns_model,
        max_duration_seconds=0.08,
    )
    assert shared_res["status"] == "timed_out"
    assert shared_res["stepsExecuted"] < 5


@pytest.mark.anyio
async def test_agent_preserves_partial_traces_on_later_provider_and_empty_errors() -> None:
    kb_id = "11111111-1111-1111-1111-111111111111"

    async def mock_ask(_scoped_id, _params):
        return {
            "answer": "Policy allows 20 days [Source 1].",
            "sources": [
                {
                    "chunkId": "chunk-1",
                    "documentId": "doc-1",
                    "filename": "hr.txt",
                    "chunkIndex": 0,
                    "score": 0.95,
                    "reference": "[Source 1]",
                    "cited": True,
                }
            ],
            "sourceReferences": ["[Source 1]"],
            "usedChunks": 1,
            "insufficientContext": False,
        }

    registry = create_default_tool_registry(kb_ask_fn=mock_ask)

    # First-iteration provider error leaves partial_execution=None
    async def fail_turn_one(_contents, _decls, _sys):
        raise LLMServiceError("Provider down", 503, "PROVIDER_UNAVAILABLE")

    with pytest.raises(LLMServiceError) as t1_err:
        await run_agent({"task": "Hi"}, registry=registry, model_step_fn=fail_turn_one)
    assert t1_err.value.partial_execution is None

    # Turn 1 completes tool, turn 2 raises 503 provider error -> partial_execution populated cleanly
    turns_provider = 0

    async def fail_turn_two(_contents, _decls, _sys):
        nonlocal turns_provider
        turns_provider += 1
        if turns_provider == 1:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(
                    AgentFunctionCall(call_id="c1", name="ask_knowledge_base", args={"question": "leave?"}),
                ),
            )
        raise LLMServiceError("Service temporarily unavailable.", 503, "PROVIDER_UNAVAILABLE")

    with pytest.raises(LLMServiceError) as t2_err:
        await run_agent(
            {"task": "Check policy", "knowledgeBaseId": kb_id},
            registry=registry,
            model_step_fn=fail_turn_two,
            verify_kb_fn=_kb_verifier_ok(kb_id),
        )
    assert t2_err.value.status_code == 503
    partial = t2_err.value.partial_execution
    assert partial is not None
    assert partial["status"] == "failed"
    assert partial["stepsExecuted"] == 2
    assert partial["totalToolCalls"] == 1
    assert partial["model"] == "gemini-2.5-flash"
    assert len(partial["trace"]) == 1
    assert partial["trace"][0]["toolName"] == "ask_knowledge_base"
    assert partial["sourceReferences"] == []
    assert partial["sources"][0]["cited"] is False
    assert partial["sources"][0]["filename"] == "hr.txt"
    assert partial["error"] == {
        "code": "PROVIDER_UNAVAILABLE",
        "message": "Service temporarily unavailable.",
    }

    # Turn 1 completes tool, turn 2 returns empty output -> partial_execution populated
    turns_empty = 0

    async def empty_turn_two(_contents, _decls, _sys):
        nonlocal turns_empty
        turns_empty += 1
        if turns_empty == 1:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(
                    AgentFunctionCall(call_id="c1", name="ask_knowledge_base", args={"question": "leave?"}),
                ),
            )
        return AgentModelStepResult(model="gemini-2.5-flash", text="   ")

    with pytest.raises(LLMServiceError) as empty_err:
        await run_agent(
            {"task": "Check policy", "knowledgeBaseId": kb_id},
            registry=registry,
            model_step_fn=empty_turn_two,
            verify_kb_fn=_kb_verifier_ok(kb_id),
        )
    assert empty_err.value.status_code == 502
    assert empty_err.value.partial_execution is not None
    assert len(empty_err.value.partial_execution["trace"]) == 1
    assert empty_err.value.partial_execution["error"]["code"] == "PROVIDER_ERROR"

    # Raw unexpected exception on turn 2 hides credentials/secrets in both error and partial trace
    turns_secret = 0

    async def secret_leak_turn_two(_contents, _decls, _sys):
        nonlocal turns_secret
        turns_secret += 1
        if turns_secret == 1:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(
                    AgentFunctionCall(call_id="c1", name="ask_knowledge_base", args={"question": "leave?"}),
                ),
            )
        raise RuntimeError("postgresql://admin:topsecret@neon.tech/db AIzaFakeKey")

    with pytest.raises(LLMServiceError) as secret_err:
        await run_agent(
            {"task": "Check policy", "knowledgeBaseId": kb_id},
            registry=registry,
            model_step_fn=secret_leak_turn_two,
            verify_kb_fn=_kb_verifier_ok(kb_id),
        )
    assert "topsecret" not in secret_err.value.message
    assert "AIzaFakeKey" not in secret_err.value.message
    assert secret_err.value.partial_execution is not None
    assert "topsecret" not in secret_err.value.partial_execution["error"]["message"]


@pytest.mark.anyio
async def test_agent_propagates_external_cancellation() -> None:
    import asyncio

    async def slow_model(_contents, _decls, _sys):
        await asyncio.sleep(1.0)
        return AgentModelStepResult(model="gemini-2.5-flash", text="Done")

    task = asyncio.create_task(
        run_agent({"task": "Wait"}, model_step_fn=slow_model, max_duration_seconds=5.0)
    )
    await asyncio.sleep(0.02)
    task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await task


@pytest.mark.anyio
async def test_agent_distinguishes_retrieved_from_cited_sources() -> None:
    kb_id = "11111111-1111-1111-1111-111111111111"

    async def mock_search(_scoped_id, _params):
        return {
            "totalResults": 4,
            "results": [
                {"chunkId": "c1", "documentId": "d1", "filename": "f1.txt", "chunkIndex": 0, "score": 0.95, "text": "Chunk 1"},
                {"chunkId": "c2", "documentId": "d1", "filename": "f1.txt", "chunkIndex": 1, "score": 0.88, "text": "Chunk 2"},
                {"chunkId": "c3", "documentId": "d2", "filename": "f2.txt", "chunkIndex": 0, "score": 0.82, "text": "Chunk 3"},
                {"chunkId": "c4", "documentId": "d2", "filename": "f2.txt", "chunkIndex": 1, "score": 0.70, "text": "Chunk 4"},
            ],
        }

    reg = create_default_tool_registry(kb_search_fn=mock_search)
    turn = 0

    async def partial_cite_model(_contents, _decls, _sys):
        nonlocal turn
        turn += 1
        if turn == 1:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(AgentFunctionCall(call_id="c1", name="search_knowledge_base", args={"query": "leave"}),),
            )
        # Cites only Sources 1 and 3 out of 4 retrieved sources, mentioning prose "data source 2"
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            text="Confirmed by data source 2: Policy A [Source 1] and Policy B [Source 3], plus [Source 1] again.",
        )

    res = await run_agent(
        {"task": "Summarize policy", "knowledgeBaseId": kb_id},
        registry=reg,
        model_step_fn=partial_cite_model,
        verify_kb_fn=_kb_verifier_ok(kb_id),
    )
    assert res["sourceReferences"] == ["[Source 1]", "[Source 3]"]
    assert len(res["sources"]) == 4
    assert [s["cited"] for s in res["sources"]] == [True, False, True, False]
    assert [s["reference"] for s in res["sources"]] == [
        "[Source 1]",
        "[Source 2]",
        "[Source 3]",
        "[Source 4]",
    ]

    # When final answer contains no citations, no citations are fabricated
    turn_no_cite = 0

    async def uncited_answer_model(_contents, _decls, _sys):
        nonlocal turn_no_cite
        turn_no_cite += 1
        if turn_no_cite == 1:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(AgentFunctionCall(call_id="c1", name="search_knowledge_base", args={"query": "leave"}),),
            )
        return AgentModelStepResult(model="gemini-2.5-flash", text="General summary without source brackets.")

    uncited_res = await run_agent(
        {"task": "Summarize policy", "knowledgeBaseId": kb_id},
        registry=reg,
        model_step_fn=uncited_answer_model,
        verify_kb_fn=_kb_verifier_ok(kb_id),
    )
    assert uncited_res["sourceReferences"] == []
    assert len(uncited_res["sources"]) == 4
    assert all(s["cited"] is False for s in uncited_res["sources"])


@pytest.mark.anyio
async def test_agent_remaps_colliding_tool_citations_and_reuses_chunk_ids() -> None:
    kb_id = "11111111-1111-1111-1111-111111111111"
    ask_call = 0

    original_first_ask = {
        "answer": "Policy X from call 1 [Source 1] and data source 1 in prose.",
        "sources": [
            {"id": 1, "chunkId": "chunk-a", "documentId": "d1", "filename": "a.txt", "chunkIndex": 0, "score": 0.9, "reference": "[Source 1]", "cited": True},
            {"id": 2, "chunkId": "chunk-b", "documentId": "d1", "filename": "b.txt", "chunkIndex": 1, "score": 0.8, "reference": "[Source 2]", "cited": False},
        ],
        "sourceReferences": ["[Source 1]"],
    }
    original_second_ask = {
        "answer": "Policy Y from call 2 [Source 1] corroborated by [Source 2].",
        "sources": [
            # Same local [Source 1] label as call 1, but different chunk-c!
            {"id": 1, "chunkId": "chunk-c", "documentId": "d2", "filename": "c.txt", "chunkIndex": 0, "score": 0.92, "reference": "[Source 1]", "cited": True},
            # Repeated chunk-a -> must reuse global [Source 1] instead of creating Source 4!
            {"id": 2, "chunkId": "chunk-a", "documentId": "d1", "filename": "a.txt", "chunkIndex": 0, "score": 0.95, "reference": "[Source 2]", "cited": True},
        ],
        "sourceReferences": ["[Source 1]", "[Source 2]"],
    }

    async def mock_ask(_scoped_id, _params):
        nonlocal ask_call
        ask_call += 1
        return original_first_ask if ask_call == 1 else original_second_ask

    async def mock_search(_scoped_id, _params):
        return {
            "totalResults": 2,
            "results": [
                {"chunkId": "chunk-c", "documentId": "d2", "filename": "c.txt", "chunkIndex": 0, "score": 0.93, "text": "Repeated C"},
                {"chunkId": "chunk-d", "documentId": "d3", "filename": "d.txt", "chunkIndex": 0, "score": 0.77, "text": "New D"},
            ],
        }

    reg = create_default_tool_registry(kb_ask_fn=mock_ask, kb_search_fn=mock_search)
    captured_tool_responses: list[dict] = []
    turn = 0

    async def multi_turn_model(contents, _decls, _sys):
        nonlocal turn
        turn += 1
        if turn == 1:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(AgentFunctionCall(call_id="c1", name="ask_knowledge_base", args={"question": "q1"}),),
            )
        if turn == 2:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(
                    AgentFunctionCall(call_id="c2", name="ask_knowledge_base", args={"question": "q2"}),
                    AgentFunctionCall(call_id="c3", name="search_knowledge_base", args={"query": "q3"}),
                ),
            )
        # Inspect remapped function responses passed back to Gemini on turn 2
        for part in contents[-1].parts:
            captured_tool_responses.append(part.function_response.response["untrustedToolOutput"])
        return AgentModelStepResult(
            model="gemini-2.5-flash",
            text="Combined answer [Source 1], [Source 3], and [Source 4].",
        )

    res = await run_agent(
        {"task": "Multi-tool check", "knowledgeBaseId": kb_id},
        registry=reg,
        model_step_fn=multi_turn_model,
        verify_kb_fn=_kb_verifier_ok(kb_id),
    )

    # Original caller/tool dicts must not be mutated
    assert original_second_ask["sources"][0]["reference"] == "[Source 1]"
    assert original_second_ask["answer"].startswith("Policy Y from call 2 [Source 1]")

    # Model-visible Ask 2 had its answer remapped to [Source 3] and [Source 1], leaving prose untouched!
    ask2_model = captured_tool_responses[0]
    assert "[Source 3]" in ask2_model["answer"]
    assert "[Source 1]" in ask2_model["answer"]
    assert ask2_model["sourceReferences"] == ["[Source 3]", "[Source 1]"]
    search_model = captured_tool_responses[1]
    assert [hit["reference"] for hit in search_model["results"]] == ["[Source 3]", "[Source 4]"]

    assert [s["chunkId"] for s in res["sources"]] == ["chunk-a", "chunk-b", "chunk-c", "chunk-d"]
    assert [s["reference"] for s in res["sources"]] == ["[Source 1]", "[Source 2]", "[Source 3]", "[Source 4]"]
    assert res["sources"][0]["score"] == 0.95  # Keeps highest score on dedup
    assert res["sourceReferences"] == ["[Source 1]", "[Source 3]", "[Source 4]"]
    assert [s["cited"] for s in res["sources"]] == [True, False, True, True]


@pytest.mark.anyio
async def test_agent_validates_final_citations_and_allows_non_kb_tasks() -> None:
    kb_id = "11111111-1111-1111-1111-111111111111"

    async def mock_search(_scoped_id, _params):
        return {
            "totalResults": 1,
            "results": [{"chunkId": "c1", "documentId": "d1", "filename": "f1.txt", "chunkIndex": 0, "score": 0.9, "text": "Only source 1"}],
        }

    reg = create_default_tool_registry(kb_search_fn=mock_search)
    turn = 0

    async def fabricated_cite_model(_contents, _decls, _sys):
        nonlocal turn
        turn += 1
        if turn == 1:
            return AgentModelStepResult(
                model="gemini-2.5-flash",
                function_calls=(AgentFunctionCall(call_id="c1", name="search_knowledge_base", args={"query": "leave"}),),
            )
        return AgentModelStepResult(model="gemini-2.5-flash", text="Unsupported fact [Source 99].")

    with pytest.raises(AgentServiceError) as cite_err:
        await run_agent(
            {"task": "Check leave", "knowledgeBaseId": kb_id},
            registry=reg,
            model_step_fn=fabricated_cite_model,
            verify_kb_fn=_kb_verifier_ok(kb_id),
        )
    assert cite_err.value.code == "INVALID_SOURCE_REFERENCE"
    assert cite_err.value.status_code == 502
    assert cite_err.value.partial_execution is not None
    assert len(cite_err.value.partial_execution["sources"]) == 1
    assert cite_err.value.partial_execution["sourceReferences"] == []

    # Non-KB task does not require or fail on literal text "[Source 1]"
    async def non_kb_model(_contents, _decls, _sys):
        return AgentModelStepResult(model="gemini-2.5-flash", text="Echo of user text [Source 1] with no KB.")

    non_kb_res = await run_agent({"task": "Echo"}, model_step_fn=non_kb_model)
    assert non_kb_res["status"] == "completed"
    assert non_kb_res["sources"] == []
    assert non_kb_res["sourceReferences"] == []


def test_bound_tool_output_for_model_preserves_valid_json_and_citations() -> None:
    import json
    from app.ai_core.agent_service import MAX_TOOL_RESULT_CHARS, _bound_tool_output_for_model

    oversized_results = [
        {
            "chunkId": f"chunk-{i}",
            "documentId": "doc-1",
            "filename": f"file_{i}.txt",
            "chunkIndex": i,
            "score": round(0.95 - i * 0.02, 2),
            "reference": f"[Source {i + 1}]",
            "text": f"Unicode content üñîçødë 🚀 chunk {i}: " + ("A" * 1800),
            "metadata": {"extra": "X" * 500},
        }
        for i in range(10)
    ]
    original = {
        "knowledgeBaseId": "kb-1",
        "query": "large query",
        "totalResults": 10,
        "results": oversized_results,
        "citationMapping": [{"reference": f"[Source {i + 1}]", "chunkId": f"chunk-{i}"} for i in range(10)],
        "api_key": "must_be_redacted",
    }

    bounded = _bound_tool_output_for_model(original)
    serialized = json.dumps(bounded, ensure_ascii=False, default=str)
    assert len(serialized) <= MAX_TOOL_RESULT_CHARS
    assert bounded["truncated"] is True
    assert bounded["originalCharacters"] > MAX_TOOL_RESULT_CHARS
    assert bounded["api_key"] == "[REDACTED]"
    assert isinstance(bounded["citationMapping"], list) and len(bounded["citationMapping"]) > 0
    assert bounded["results"][0]["reference"] == "[Source 1]"
    # Original application dict must remain completely untouched
    assert original["api_key"] == "must_be_redacted"
    assert len(original["results"]) == 10
    assert "truncated" not in original

    # Tight budget falls back cleanly to valid minimal JSON within budget
    tiny = _bound_tool_output_for_model(
        {"status": "ok", "sourceReferences": ["[Source 1]"], "results": oversized_results},
        max_chars=100,
    )
    assert len(json.dumps(tiny, ensure_ascii=False, default=str)) <= 100
    assert tiny["truncated"] is True


@pytest.mark.anyio
async def test_concurrent_agent_executions_do_not_share_citation_state() -> None:
    import asyncio

    kb_id = "11111111-1111-1111-1111-111111111111"

    async def mock_search(_scoped_id, params):
        query = params["query"]
        await asyncio.sleep(0.01)
        return {
            "totalResults": 1,
            "results": [
                {
                    "chunkId": f"chunk-{query}",
                    "documentId": f"doc-{query}",
                    "filename": f"{query}.txt",
                    "chunkIndex": 0,
                    "score": 0.9,
                    "text": f"Text for {query}",
                }
            ],
        }

    reg = create_default_tool_registry(kb_search_fn=mock_search)

    def make_model(query_label: str):
        turn = 0

        async def model_fn(_contents, _decls, _sys):
            nonlocal turn
            turn += 1
            if turn == 1:
                return AgentModelStepResult(
                    model="gemini-2.5-flash",
                    function_calls=(
                        AgentFunctionCall(call_id="c1", name="search_knowledge_base", args={"query": query_label}),
                    ),
                )
            return AgentModelStepResult(model="gemini-2.5-flash", text=f"Answer for {query_label} [Source 1].")

        return model_fn

    res_a, res_b = await asyncio.gather(
        run_agent({"task": "A", "knowledgeBaseId": kb_id}, registry=reg, model_step_fn=make_model("alpha"), verify_kb_fn=_kb_verifier_ok(kb_id)),
        run_agent({"task": "B", "knowledgeBaseId": kb_id}, registry=reg, model_step_fn=make_model("beta"), verify_kb_fn=_kb_verifier_ok(kb_id)),
    )
    assert res_a["sources"][0]["chunkId"] == "chunk-alpha"
    assert res_a["sources"][0]["reference"] == "[Source 1]"
    assert res_b["sources"][0]["chunkId"] == "chunk-beta"
    assert res_b["sources"][0]["reference"] == "[Source 1]"
