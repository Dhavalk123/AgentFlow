import asyncio
from copy import deepcopy
import pytest
from app.ai_core.builtin_tools import create_default_tool_registry
from app.ai_core.errors import (
    ExtractorServiceError,
    LLMServiceError,
    WorkflowServiceError,
)
from app.ai_core.tool_registry import ToolDefinition, ToolRegistry
from app.engine.conditions import evaluate_condition
from app.engine.references import resolve_value
from app.engine.templates import list_workflow_templates
from app.engine.workflow_service import run_workflow


def _mock_services():
    async def summarize_fn(params):
        return {
            "summary": f"Summary: {params['text'][:40]}",
            "model": "gemini-2.5-flash",
            "originalWordCount": len(params["text"].split()),
            "summaryWordCount": 3,
            "reductionPercentage": 50.0,
        }

    async def extract_fn(params):
        years = 5 if "5 years" in params["text"] else 1
        return {
            "data": {
                "name": "Ada Lovelace",
                "role": "Backend Engineer",
                "yearsExperience": years,
                "skills": ["Python", "FastAPI"],
            },
            "fields": params["fields"],
            "model": "gemini-2.5-flash",
        }

    async def kb_search_fn(kb_id, params):
        return {
            "knowledgeBaseId": kb_id,
            "query": params["query"],
            "totalResults": 1,
            "results": [
                {
                    "chunkId": "chunk-1",
                    "documentId": "doc-1",
                    "filename": "leave_policy.pdf",
                    "chunkIndex": 0,
                    "score": 0.91,
                    "text": "Employees receive 20 days annual leave.",
                    "reference": "[Source 1]",
                }
            ],
        }

    async def kb_ask_fn(kb_id, params):
        return {
            "knowledgeBaseId": kb_id,
            "answer": "Employees receive 20 days annual leave [Source 1].",
            "sources": [
                {
                    "chunkId": "chunk-1",
                    "documentId": "doc-1",
                    "filename": "leave_policy.pdf",
                    "chunkIndex": 0,
                    "score": 0.91,
                    "reference": "[Source 1]",
                }
            ],
            "sourceReferences": ["[Source 1]"],
            "retrievedChunks": 1,
            "usedChunks": 1,
            "contextCharacterCount": 38,
            "model": "gemini-2.5-flash",
            "insufficientContext": False,
        }

    return summarize_fn, extract_fn, kb_search_fn, kb_ask_fn


def test_typed_value_preservation_and_condition_operators() -> None:
    inputs = {"count": 5, "flag": True, "tags": ["ai", "python"], "nested": {"k": 2}}
    node_outputs = {"extract": {"data": {"score": 8.5, "passed": False}}}

    assert resolve_value("{{input.count}}", inputs, node_outputs) == 5
    assert isinstance(resolve_value("{{input.count}}", inputs, node_outputs), int)
    assert resolve_value("{{input.flag}}", inputs, node_outputs) is True
    assert resolve_value("{{input.tags}}", inputs, node_outputs) == ["ai", "python"]
    assert resolve_value("{{nodes.extract.output.data.score}}", inputs, node_outputs) == 8.5
    assert (
        resolve_value("Score is {{nodes.extract.output.data.score}}", inputs, node_outputs)
        == "Score is 8.5"
    )

    with pytest.raises(WorkflowServiceError) as missing_ref:
        resolve_value("{{input.missingField}}", inputs, node_outputs)
    assert missing_ref.value.code == "UNRESOLVED_WORKFLOW_REFERENCE"

    assert evaluate_condition(5, "equals", 5) is True
    assert evaluate_condition(True, "equals", 1) is False
    assert evaluate_condition(True, "not_equals", 1) is True
    assert evaluate_condition(5, "greater_than", 3) is True
    assert evaluate_condition(3, "greater_than_or_equal", 3) is True
    assert evaluate_condition(2, "less_than", 3) is True
    assert evaluate_condition(3, "less_than_or_equal", 3) is True
    assert evaluate_condition("AgentFlow engine", "contains", "Flow") is True
    assert evaluate_condition(["python", "pgvector"], "contains", "pgvector") is True
    assert evaluate_condition("ok", "exists") is True
    assert evaluate_condition(0, "exists") is True
    assert evaluate_condition(None, "exists") is False


@pytest.mark.anyio
async def test_builtin_templates_execute_both_branches_and_skip_unselected() -> None:
    summarize_fn, extract_fn, kb_search_fn, kb_ask_fn = _mock_services()
    templates = {t["id"]: t["definition"] for t in list_workflow_templates()}

    # 1. Sequential text summarization template
    registry = create_default_tool_registry(
        summarize_fn=summarize_fn,
        extract_fn=extract_fn,
        kb_search_fn=kb_search_fn,
        kb_ask_fn=kb_ask_fn,
    )
    seq_res = await run_workflow(
        templates["text-summarization"],
        {"text": "AgentFlow automates multi-step AI pipelines reliably."},
        registry=registry,
    )
    assert seq_res["status"] == "completed"
    assert seq_res["executedNodes"] == 3
    assert seq_res["finalOutput"]["reductionPercentage"] == 50.0

    # 2. Candidate screening template: TRUE branch executes summarize_qualified; skips rejected_output
    summarize_calls = 0

    async def counting_summarize(params):
        nonlocal summarize_calls
        summarize_calls += 1
        return await summarize_fn(params)

    branch_registry = create_default_tool_registry(
        summarize_fn=counting_summarize,
        extract_fn=extract_fn,
    )
    true_res = await run_workflow(
        templates["candidate-screening"],
        {"text": "Ada has 5 years of Python experience."},
        registry=branch_registry,
    )
    assert true_res["status"] == "completed"
    assert true_res["finalOutput"]["decision"] == "shortlisted"
    assert isinstance(true_res["finalOutput"]["candidate"]["yearsExperience"], int)
    assert summarize_calls == 1
    assert [step["nodeId"] for step in true_res["trace"]] == [
        "start",
        "extract_candidate",
        "check_experience",
        "summarize_qualified",
        "qualified_output",
    ]
    assert true_res["trace"][2]["selectedBranch"] == "true"

    # FALSE branch skips summarize_qualified completely
    summarize_calls = 0
    false_res = await run_workflow(
        templates["candidate-screening"],
        {"text": "Junior developer with 1 year experience."},
        registry=branch_registry,
    )
    assert false_res["status"] == "completed"
    assert false_res["finalOutput"]["decision"] == "not_qualified"
    assert summarize_calls == 0
    assert [step["nodeId"] for step in false_res["trace"]] == [
        "start",
        "extract_candidate",
        "check_experience",
        "rejected_output",
    ]
    assert false_res["trace"][2]["selectedBranch"] == "false"

    # 3. Knowledge base research & summarization template enforces KB scope and preserves sources
    seen_kb_id: list[str] = []

    async def verifying_kb(kb_id: str):
        seen_kb_id.append(kb_id)
        return {"id": kb_id}

    kb_wf = deepcopy(templates["kb-research-summary"])
    scoped_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    kb_wf["knowledgeBaseId"] = scoped_id
    kb_res = await run_workflow(
        kb_wf,
        {"question": "What is the annual leave policy?"},
        registry=registry,
        verify_kb_fn=verifying_kb,
    )
    assert seen_kb_id == [scoped_id]
    assert kb_res["status"] == "completed"
    assert kb_res["knowledgeBaseId"] == scoped_id
    assert kb_res["sourceReferences"] == ["[Source 1]"]
    assert kb_res["sources"][0]["filename"] == "leave_policy.pdf"


@pytest.mark.anyio
async def test_agent_node_execution_and_non_completed_failure() -> None:
    kb_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
    agent_wf = {
        "name": "Agent Policy Workflow",
        "entryNode": "start",
        "knowledgeBaseId": kb_id,
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["topic"]}},
            {
                "id": "research_agent",
                "type": "agent",
                "config": {"task": "Research {{input.topic}}", "maxSteps": 4},
            },
            {
                "id": "done",
                "type": "output",
                "config": {"outputs": {"answer": "{{nodes.research_agent.output.answer}}"}},
            },
        ],
        "edges": [
            {"source": "start", "target": "research_agent"},
            {"source": "research_agent", "target": "done"},
        ],
    }

    async def ok_agent(payload):
        assert payload["knowledgeBaseId"] == kb_id
        assert payload["task"] == "Research annual leave"
        return {
            "answer": "20 days [Source 1].",
            "status": "completed",
            "model": "gemini-2.5-flash",
            "knowledgeBaseId": kb_id,
            "stepsExecuted": 2,
            "totalToolCalls": 1,
            "durationMs": 25,
            "sources": [
                {
                    "chunkId": "c1",
                    "documentId": "d1",
                    "filename": "hr.pdf",
                    "chunkIndex": 0,
                    "score": 0.9,
                    "reference": "[Source 1]",
                }
            ],
            "sourceReferences": ["[Source 1]"],
            "trace": [],
        }

    ok_res = await run_workflow(
        agent_wf,
        {"topic": "annual leave"},
        agent_runner=ok_agent,
        verify_kb_fn=lambda kid: _async_val({"id": kid}),
    )
    assert ok_res["status"] == "completed"
    assert ok_res["finalOutput"]["answer"] == "20 days [Source 1]."
    assert ok_res["sourceReferences"] == ["[Source 1]"]
    assert ok_res["trace"][1]["agentMetadata"]["totalToolCalls"] == 1

    # Non-completed agent status must be treated as explicit node failure without retry
    agent_attempts = 0

    async def incomplete_agent(_payload):
        nonlocal agent_attempts
        agent_attempts += 1
        return {
            "answer": "Stopped early.",
            "status": "max_steps_reached",
            "model": "gemini-2.5-flash",
            "sources": [],
            "sourceReferences": [],
        }

    fail_res = await run_workflow(
        agent_wf,
        {"topic": "annual leave"},
        agent_runner=incomplete_agent,
        verify_kb_fn=lambda kid: _async_val({"id": kid}),
    )
    assert agent_attempts == 1
    assert fail_res["status"] == "failed"
    assert fail_res["error"]["code"] == "AGENT_EXECUTION_INCOMPLETE"
    assert [s["status"] for s in fail_res["trace"]] == ["completed", "failed"]


async def _async_val(v):
    return v


@pytest.mark.anyio
async def test_transient_retry_and_permanent_failure_no_retry() -> None:
    attempts = 0

    async def flaky_summarize(params):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise LLMServiceError("Temporarily overloaded", 503, "PROVIDER_UNAVAILABLE")
        return {
            "summary": "Recovered on retry.",
            "model": "gemini-2.5-flash",
            "reductionPercentage": 20.0,
        }

    registry = create_default_tool_registry(summarize_fn=flaky_summarize)
    wf = {
        "name": "Retry Test",
        "entryNode": "start",
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["text"]}},
            {
                "id": "sum",
                "type": "tool",
                "config": {"toolName": "summarize_text", "arguments": {"text": "{{input.text}}"}},
                "retry": {"maxRetries": 2},
            },
            {"id": "end", "type": "output", "config": {"outputs": {"summary": "{{nodes.sum.output.summary}}"}}},
        ],
        "edges": [{"source": "start", "target": "sum"}, {"source": "sum", "target": "end"}],
    }

    retry_res = await run_workflow(
        wf,
        {"text": "Test retry flow."},
        registry=registry,
        retry_backoff_seconds=0.0,
    )
    assert attempts == 2
    assert retry_res["status"] == "completed"
    assert retry_res["trace"][1]["attemptCount"] == 2

    # Permanent failure must NOT retry even when maxRetries=2
    perm_attempts = 0

    async def bad_extract(_params):
        nonlocal perm_attempts
        perm_attempts += 1
        raise ExtractorServiceError("Malformed JSON output from AI")

    perm_registry = create_default_tool_registry(extract_fn=bad_extract)
    perm_wf = {
        "name": "Permanent Fail Test",
        "entryNode": "start",
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["text"]}},
            {
                "id": "ext",
                "type": "tool",
                "config": {"toolName": "extract_structured_data", "arguments": {"text": "{{input.text}}", "fields": ["name"]}},
                "retry": {"maxRetries": 2},
            },
            {"id": "end", "type": "output", "config": {"outputs": {"data": "{{nodes.ext.output.data}}"}}},
        ],
        "edges": [{"source": "start", "target": "ext"}, {"source": "ext", "target": "end"}],
    }

    perm_res = await run_workflow(
        perm_wf,
        {"text": "Extract name."},
        registry=perm_registry,
        retry_backoff_seconds=0.0,
    )
    assert perm_attempts == 1
    assert perm_res["status"] == "failed"
    assert perm_res["finalOutput"] is None
    assert perm_res["error"]["code"] == "INVALID_AI_OUTPUT"
    assert perm_res["trace"][0]["status"] == "completed"
    assert perm_res["trace"][1]["attemptCount"] == 1
    assert perm_res["trace"][1]["status"] == "failed"


@pytest.mark.anyio
async def test_enforces_wall_clock_deadline_during_awaited_tool_and_trace_privacy() -> None:
    registry = ToolRegistry()

    async def slow_tool(_args, _ctx):
        await asyncio.sleep(0.5)
        return {"ok": True}

    registry.register(
        ToolDefinition(
            name="slow_tool",
            description="Sleeps past deadline.",
            input_schema={
                "type": "object",
                "additionalProperties": False,
                "required": ["secretText"],
                "properties": {"secretText": {"type": "string"}},
            },
            handler=slow_tool,
        )
    )

    wf = {
        "name": "Timeout Workflow",
        "entryNode": "start",
        "nodes": [
            {"id": "start", "type": "input", "config": {}},
            {
                "id": "wait",
                "type": "tool",
                "config": {"toolName": "slow_tool", "arguments": {"secretText": "{{input.secretText}}"}},
                "retry": {"maxRetries": 2},
            },
            {"id": "end", "type": "output", "config": {"outputs": {"ok": "{{nodes.wait.output.ok}}"}}},
        ],
        "edges": [{"source": "start", "target": "wait"}, {"source": "wait", "target": "end"}],
    }

    sensitive_blob = "CONFIDENTIAL_DOC_" + ("X" * 600)
    res = await run_workflow(
        wf,
        {"secretText": sensitive_blob},
        registry=registry,
        max_duration_seconds=0.05,
        retry_backoff_seconds=0.0,
    )
    assert res["status"] == "timed_out"
    assert res["error"]["code"] == "WORKFLOW_TIMEOUT"
    assert res["trace"][-1]["nodeId"] == "wait"
    assert res["trace"][-1]["status"] == "timed_out"
    # Verify trace summaries do not leak full oversized sensitive content
    assert len(res["trace"][-1]["inputSummary"] or "") <= 400
    assert sensitive_blob not in (res["trace"][-1]["inputSummary"] or "")


@pytest.mark.anyio
async def test_candidate_screening_regression_rejects_string_experience_from_live_bug() -> None:
    import json
    from app.ai_core.extractor_service import extract_data
    from app.ai_core.llm_service import LLMResponse
    from app.ai_core.summarizer_service import summarize_text

    templates = {t["id"]: t["definition"] for t in list_workflow_templates()}
    screening_wf = deepcopy(templates["candidate-screening"])
    # Verify template requests native numeric yearsExperience
    extract_args = screening_wf["nodes"][1]["config"]["arguments"]
    assert extract_args["fieldTypes"]["yearsExperience"] == "number"

    # 1. Replicate buggy LLM string output ("5 years") -> extractor rejects strictly with INVALID_AI_OUTPUT
    async def buggy_llm(_prompt: str, _system: str | None) -> LLMResponse:
        return LLMResponse(
            text=json.dumps(
                {
                    "name": "Priya Nair",
                    "role": "Backend Engineer",
                    "yearsExperience": "5 years",
                    "skills": ["Python", "PostgreSQL"],
                }
            ),
            model="mock-gemini",
        )

    async def real_extract_with_buggy_llm(params):
        return await extract_data(params, generate_fn=buggy_llm)

    buggy_registry = create_default_tool_registry(extract_fn=real_extract_with_buggy_llm)
    buggy_res = await run_workflow(
        screening_wf,
        {"text": "Priya Nair is a Backend Engineer with 5 years of Python and PostgreSQL experience."},
        registry=buggy_registry,
    )
    assert buggy_res["status"] == "failed"
    assert buggy_res["error"]["code"] == "INVALID_AI_OUTPUT"
    assert buggy_res["trace"][1]["nodeId"] == "extract_candidate"
    assert buggy_res["trace"][1]["status"] == "failed"

    # 2. When LLM returns native JSON number 5, true branch evaluates >= 3 and finishes
    async def fixed_llm(_prompt: str, _system: str | None) -> LLMResponse:
        return LLMResponse(
            text=json.dumps(
                {
                    "name": "Priya Nair",
                    "role": "Backend Engineer",
                    "yearsExperience": 5,
                    "skills": ["Python", "PostgreSQL"],
                }
            ),
            model="mock-gemini",
        )

    async def summary_llm(_prompt: str, _system: str | None) -> LLMResponse:
        return LLMResponse(text="Priya Nair is a strong backend candidate.", model="mock-gemini")

    fixed_registry = create_default_tool_registry(
        extract_fn=lambda params: extract_data(params, generate_fn=fixed_llm),
        summarize_fn=lambda params: summarize_text(params, generate_fn=summary_llm),
    )
    ok_res = await run_workflow(
        screening_wf,
        {"text": "Priya Nair is a Backend Engineer with 5 years of Python and PostgreSQL experience."},
        registry=fixed_registry,
    )
    assert ok_res["status"] == "completed"
    assert ok_res["finalOutput"]["decision"] == "shortlisted"
    assert ok_res["finalOutput"]["candidate"]["yearsExperience"] == 5
    assert ok_res["trace"][2]["selectedBranch"] == "true"


@pytest.mark.anyio
async def test_nested_agent_receives_remaining_budget_preserves_metadata_and_blocks_downstream() -> None:
    kb_id = "cccccccc-cccc-cccc-cccc-cccccccccccc"
    downstream_called = False

    async def downstream_tool(_params):
        nonlocal downstream_called
        downstream_called = True
        return {"summary": "should not run"}

    reg = create_default_tool_registry(summarize_fn=downstream_tool)

    wf = {
        "name": "Nested Agent Failure Workflow",
        "entryNode": "start",
        "knowledgeBaseId": kb_id,
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["topic"]}},
            {
                "id": "agent_node",
                "type": "agent",
                "config": {"task": "Research {{input.topic}}", "maxSteps": 4},
                "retry": {"maxRetries": 2},
            },
            {
                "id": "after_agent",
                "type": "tool",
                "config": {
                    "toolName": "summarize_text",
                    "arguments": {"text": "{{nodes.agent_node.output.answer}}"},
                },
            },
            {
                "id": "done",
                "type": "output",
                "config": {"outputs": {"summary": "{{nodes.after_agent.output.summary}}"}},
            },
        ],
        "edges": [
            {"source": "start", "target": "agent_node"},
            {"source": "agent_node", "target": "after_agent"},
            {"source": "after_agent", "target": "done"},
        ],
    }

    # 1. Verify remaining workflow budget is passed cleanly and partial agent error does NOT replay
    received_budgets: list[float] = []
    attempts = 0

    async def failing_partial_agent(_payload, *, max_duration_seconds: float):
        nonlocal attempts
        attempts += 1
        received_budgets.append(max_duration_seconds)
        raise LLMServiceError(
            "AI provider is temporarily unavailable. Please try again later.",
            503,
            "PROVIDER_UNAVAILABLE",
            partial_execution={
                "status": "failed",
                "model": "gemini-2.5-flash",
                "knowledgeBaseId": kb_id,
                "stepsExecuted": 2,
                "totalToolCalls": 1,
                "durationMs": 15,
                "sources": [
                    {
                        "chunkId": "c1",
                        "documentId": "d1",
                        "filename": "policy.txt",
                        "chunkIndex": 0,
                        "score": 0.9,
                        "reference": "[Source 1]",
                    }
                ],
                "sourceReferences": ["[Source 1]"],
                "trace": [
                    {
                        "step": 1,
                        "iteration": 1,
                        "toolName": "ask_knowledge_base",
                        "arguments": {"question": "leave"},
                        "status": "completed",
                        "resultSummary": "20 days",
                        "durationMs": 10,
                        "error": None,
                    }
                ],
            },
        )

    partial_fail_res = await run_workflow(
        wf,
        {"topic": "leave policy"},
        registry=reg,
        agent_runner=failing_partial_agent,
        verify_kb_fn=lambda kid: _async_val({"id": kid}),
        max_duration_seconds=12.0,
        retry_backoff_seconds=0.0,
    )
    assert attempts == 1  # Partially executed agent must NOT replay even with maxRetries=2
    assert len(received_budgets) == 1
    assert 0.0 < received_budgets[0] <= 12.0
    assert downstream_called is False
    assert partial_fail_res["status"] == "failed"
    assert partial_fail_res["error"]["code"] == "PROVIDER_UNAVAILABLE"
    assert partial_fail_res["sourceReferences"] == ["[Source 1]"]
    agent_step_trace = partial_fail_res["trace"][1]
    assert agent_step_trace["status"] == "failed"
    assert agent_step_trace["attemptCount"] == 1
    assert agent_step_trace["agentMetadata"]["totalToolCalls"] == 1
    assert agent_step_trace["agentMetadata"]["trace"][0]["toolName"] == "ask_knowledge_base"

    # 2. Nested agent hits its own timeout while workflow budget remains -> AGENT_EXECUTION_TIMED_OUT
    async def agent_own_timeout(_payload, *, max_duration_seconds: float):
        assert max_duration_seconds > 1.0
        return {
            "answer": "Timed out internally.",
            "status": "timed_out",
            "model": "gemini-2.5-flash",
            "stepsExecuted": 1,
            "totalToolCalls": 1,
            "sources": [],
            "sourceReferences": [],
            "trace": [
                {
                    "step": 1,
                    "iteration": 1,
                    "toolName": "ask_knowledge_base",
                    "arguments": {"question": "leave"},
                    "status": "timed_out",
                    "resultSummary": None,
                    "durationMs": 50,
                    "error": {"code": "AGENT_TIMEOUT", "message": "Timed out"},
                }
            ],
        }

    nested_timeout_res = await run_workflow(
        wf,
        {"topic": "leave policy"},
        registry=reg,
        agent_runner=agent_own_timeout,
        verify_kb_fn=lambda kid: _async_val({"id": kid}),
        max_duration_seconds=10.0,
    )
    assert downstream_called is False
    assert nested_timeout_res["status"] == "failed"
    assert nested_timeout_res["error"]["code"] == "AGENT_EXECUTION_TIMED_OUT"
    assert nested_timeout_res["trace"][1]["agentMetadata"]["status"] == "timed_out"

    # 3. Workflow deadline expires mid-agent -> WORKFLOW_TIMEOUT
    async def hanging_agent(_payload, *, max_duration_seconds: float):
        await asyncio.sleep(0.5)
        return {"status": "completed", "answer": "late"}

    wf_timeout_res = await run_workflow(
        wf,
        {"topic": "leave policy"},
        registry=reg,
        agent_runner=hanging_agent,
        verify_kb_fn=lambda kid: _async_val({"id": kid}),
        max_duration_seconds=0.05,
        retry_backoff_seconds=0.0,
    )
    assert downstream_called is False
    assert wf_timeout_res["status"] == "timed_out"
    assert wf_timeout_res["error"]["code"] == "WORKFLOW_TIMEOUT"
