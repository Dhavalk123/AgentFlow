from copy import deepcopy
import pytest
from app.ai_core.errors import WorkflowServiceError
from app.engine.templates import list_workflow_templates
from app.engine.validator import validate_workflow


def _base_sequential_workflow() -> dict:
    return {
        "name": "Simple Summarization",
        "entryNode": "start",
        "nodes": [
            {"id": "start", "type": "input", "config": {"requiredFields": ["text"]}},
            {
                "id": "sum",
                "type": "tool",
                "config": {
                    "toolName": "summarize_text",
                    "arguments": {"text": "{{input.text}}"},
                },
            },
            {
                "id": "end",
                "type": "output",
                "config": {"outputs": {"summary": "{{nodes.sum.output.summary}}"}},
            },
        ],
        "edges": [
            {"source": "start", "target": "sum"},
            {"source": "sum", "target": "end"},
        ],
    }


def test_valid_sequential_and_builtin_templates_validate_cleanly() -> None:
    res = validate_workflow(_base_sequential_workflow())
    assert res.valid is True
    assert res.node_count == 3
    assert res.edge_count == 2
    assert res.reachable_nodes == ("start", "sum", "end")

    templates = list_workflow_templates()
    assert len(templates) == 3
    for template in templates:
        t_res = validate_workflow(template["definition"])
        assert t_res.valid is True


def test_rejects_duplicate_nodes_missing_or_multiple_entry_and_missing_output() -> None:
    dup_wf = _base_sequential_workflow()
    dup_wf["nodes"].append({"id": "sum", "type": "output", "config": {"outputs": {"a": "1"}}})
    with pytest.raises(WorkflowServiceError) as dup_err:
        validate_workflow(dup_wf)
    assert dup_err.value.code == "DUPLICATE_NODE_ID"

    no_entry = _base_sequential_workflow()
    no_entry["nodes"] = [n for n in no_entry["nodes"] if n["type"] != "input"]
    with pytest.raises(WorkflowServiceError) as missing_entry:
        validate_workflow(no_entry)
    assert missing_entry.value.code == "MISSING_ENTRY_NODE"

    multi_entry = _base_sequential_workflow()
    multi_entry["nodes"].append({"id": "start2", "type": "input", "config": {}})
    with pytest.raises(WorkflowServiceError) as multi_err:
        validate_workflow(multi_entry)
    assert multi_err.value.code == "MULTIPLE_ENTRY_NODES"

    no_output = _base_sequential_workflow()
    no_output["nodes"][2] = {"id": "end", "type": "tool", "config": {"toolName": "summarize_text", "arguments": {"text": "hi"}}}
    with pytest.raises(WorkflowServiceError) as out_err:
        validate_workflow(no_output)
    assert out_err.value.code == "MISSING_OUTPUT_NODE"


def test_rejects_invalid_edges_fanout_cycles_and_unreachable_nodes() -> None:
    missing_target = _base_sequential_workflow()
    missing_target["edges"].append({"source": "sum", "target": "ghost"})
    with pytest.raises(WorkflowServiceError) as edge_err:
        validate_workflow(missing_target)
    assert edge_err.value.code == "INVALID_WORKFLOW_EDGE"

    # Parallel fan-out from non-condition node is forbidden
    fanout = _base_sequential_workflow()
    fanout["nodes"].append(
        {"id": "end2", "type": "output", "config": {"outputs": {"x": "{{input.text}}"}}}
    )
    fanout["edges"].append({"source": "sum", "target": "end2"})
    with pytest.raises(WorkflowServiceError) as fanout_err:
        validate_workflow(fanout)
    assert fanout_err.value.code == "INVALID_WORKFLOW_EDGE"

    # Cycle detection (tool1 -> tool2 -> tool1)
    cyclic = {
        "name": "Cyclic",
        "entryNode": "start",
        "nodes": [
            {"id": "start", "type": "input", "config": {}},
            {
                "id": "cond",
                "type": "condition",
                "config": {"left": "{{input.flag}}", "operator": "equals", "right": True},
            },
            {
                "id": "t1",
                "type": "tool",
                "config": {"toolName": "summarize_text", "arguments": {"text": "hi"}},
            },
            {"id": "end", "type": "output", "config": {"outputs": {"ok": True}}},
        ],
        "edges": [
            {"source": "start", "target": "cond"},
            {"source": "cond", "target": "t1", "condition": "true"},
            {"source": "cond", "target": "end", "condition": "false"},
            {"source": "t1", "target": "cond"},
        ],
    }
    with pytest.raises(WorkflowServiceError) as cycle_err:
        validate_workflow(cyclic)
    assert cycle_err.value.code == "WORKFLOW_CYCLE_DETECTED"

    # Unreachable isolated chain
    unreachable = _base_sequential_workflow()
    unreachable["nodes"].extend(
        [
            {"id": "orphan_in", "type": "tool", "config": {"toolName": "summarize_text", "arguments": {"text": "x"}}},
            {"id": "orphan_out", "type": "output", "config": {"outputs": {"x": "1"}}},
        ]
    )
    unreachable["edges"].append({"source": "orphan_in", "target": "orphan_out"})
    with pytest.raises(WorkflowServiceError) as reach_err:
        validate_workflow(unreachable)
    assert reach_err.value.code == "UNREACHABLE_WORKFLOW_NODE"


def test_rejects_unknown_tools_kb_scope_violations_and_invalid_conditions() -> None:
    bad_tool = _base_sequential_workflow()
    bad_tool["nodes"][1]["config"]["toolName"] = "run_python"
    with pytest.raises(WorkflowServiceError) as unknown_err:
        validate_workflow(bad_tool)
    assert unknown_err.value.code == "UNKNOWN_TOOL"

    kb_without_scope = deepcopy(list_workflow_templates()[2]["definition"])
    kb_without_scope.pop("knowledgeBaseId", None)
    with pytest.raises(WorkflowServiceError) as kb_err:
        validate_workflow(kb_without_scope)
    assert kb_err.value.code == "KNOWLEDGE_BASE_SCOPE_REQUIRED"

    agent_override = _base_sequential_workflow()
    agent_override["knowledgeBaseId"] = "11111111-1111-1111-1111-111111111111"
    agent_override["nodes"][1] = {
        "id": "sum",
        "type": "agent",
        "config": {
            "task": "Search KB",
            "knowledgeBaseId": "22222222-2222-2222-2222-222222222222",
        },
    }
    with pytest.raises(WorkflowServiceError) as override_err:
        validate_workflow(agent_override)
    assert override_err.value.code == "INVALID_WORKFLOW"

    bad_branch = deepcopy(list_workflow_templates()[1]["definition"])
    bad_branch["edges"] = [
        e for e in bad_branch["edges"] if not (e["source"] == "check_experience" and e.get("condition") == "false")
    ]
    # Keep rejected_output connected? Removing edge raises INVALID_CONDITION_BRANCHES first.
    with pytest.raises(WorkflowServiceError) as branch_err:
        validate_workflow(bad_branch)
    assert branch_err.value.code == "INVALID_CONDITION_BRANCHES"


def test_rejects_unsafe_forward_and_cross_branch_references_and_limits() -> None:
    unsafe_ref = _base_sequential_workflow()
    unsafe_ref["nodes"][1]["config"]["arguments"]["text"] = "{{__import__('os').system('ls')}}"
    with pytest.raises(WorkflowServiceError) as ref_err:
        validate_workflow(unsafe_ref)
    assert ref_err.value.code == "INVALID_WORKFLOW_REFERENCE"

    forward_ref = _base_sequential_workflow()
    forward_ref["nodes"][1]["config"]["arguments"]["text"] = "{{nodes.end.output.summary}}"
    with pytest.raises(WorkflowServiceError) as fwd_err:
        validate_workflow(forward_ref)
    assert fwd_err.value.code == "INVALID_WORKFLOW_REFERENCE"

    # Cross-branch reference: rejected_output tries to read summarize_qualified from true branch!
    cross_branch = deepcopy(list_workflow_templates()[1]["definition"])
    cross_branch["nodes"][5]["config"]["outputs"]["oops"] = "{{nodes.summarize_qualified.output.summary}}"
    with pytest.raises(WorkflowServiceError) as cross_err:
        validate_workflow(cross_branch)
    assert cross_err.value.code == "INVALID_WORKFLOW_REFERENCE"

    # Too many nodes
    too_many = _base_sequential_workflow()
    too_many["nodes"] = [too_many["nodes"][0]] + [
        {"id": f"n{i}", "type": "tool", "config": {"toolName": "summarize_text", "arguments": {"text": "x"}}}
        for i in range(20)
    ] + [too_many["nodes"][2]]
    with pytest.raises(WorkflowServiceError) as limit_err:
        validate_workflow(too_many)
    assert limit_err.value.code == "WORKFLOW_LIMIT_EXCEEDED"
