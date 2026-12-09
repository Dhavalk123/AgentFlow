import asyncio
import inspect
import json
import logging
import re
import time
from typing import Any, Awaitable, Callable
from ..ai_core.agent_service import (
    MAX_AGENT_DURATION_SECONDS,
    _clean_text_preview,
    _collect_kb_sources,
    _sanitize_trace_value,
    run_agent,
)
from ..ai_core.builtin_tools import default_tool_registry
from ..ai_core.errors import ServiceError, WorkflowServiceError
from ..ai_core.knowledge_base_service import get_knowledge_base
from ..ai_core.tool_registry import ToolExecutionContext, ToolRegistry
from .conditions import evaluate_condition_node
from .errors_helper import UNSAFE_SEGMENT_NAMES
from .models import (
    DEFAULT_RETRY_BACKOFF_SECONDS,
    DEFAULT_WORKFLOW_DURATION_SECONDS,
    MAX_EXECUTED_NODES,
    MAX_WORKFLOW_DURATION_SECONDS,
    MAX_WORKFLOW_INPUT_CHARS,
    MAX_WORKFLOW_INPUT_KEYS,
    MAX_WORKFLOW_TRACE_PREVIEW_CHARS,
    WorkflowEdge,
    WorkflowNode,
)
from .references import resolve_value
from .validator import validate_workflow

logger = logging.getLogger(__name__)

_TRANSIENT_STATUS_CODES = frozenset({429, 503, 504})
_TRANSIENT_ERROR_CODES = frozenset(
    {
        "RATE_LIMIT",
        "PROVIDER_UNAVAILABLE",
        "PROVIDER_TIMEOUT",
        "DATABASE_UNAVAILABLE",
    }
)
_PREVIEW_CAP = 160
_SECRET_LEAK_RE = re.compile(r"(postgresql://|postgres://|AIza[0-9A-Za-z_-]+)", re.IGNORECASE)

AgentRunnerFn = Callable[..., Awaitable[dict[str, Any]]]
VerifyKbFn = Callable[[str], Awaitable[dict[str, Any]]]


def _is_transient_failure(error: Exception) -> bool:
    if isinstance(error, TimeoutError):
        return True
    if isinstance(error, ServiceError):
        return (
            error.status_code in _TRANSIENT_STATUS_CODES
            or error.code in _TRANSIENT_ERROR_CODES
        )
    return False


def _sanitize_error(error: Exception) -> dict[str, str]:
    if isinstance(error, TimeoutError):
        return {
            "code": "WORKFLOW_TIMEOUT",
            "message": "Workflow node execution exceeded its timeout limit.",
        }
    if isinstance(error, ServiceError):
        safe_msg = _SECRET_LEAK_RE.sub("[REDACTED]", error.message)
        return {"code": error.code, "message": safe_msg}
    return {
        "code": "WORKFLOW_NODE_ERROR",
        "message": "Workflow node failed during execution.",
    }


def _safe_summary_payload(data: Any) -> str:
    """Builds a compact, redacted trace summary without dumping full document contents."""
    sanitized = _sanitize_trace_value(data)
    if isinstance(sanitized, dict):
        compact: dict[str, Any] = {}
        for idx, (k, v) in enumerate(sanitized.items()):
            if idx >= 8:
                compact["_extraKeys"] = len(sanitized) - 8
                break
            if isinstance(v, str):
                compact[k] = _clean_text_preview(v, _PREVIEW_CAP)
            else:
                compact[k] = v
        serialized = json.dumps(compact, ensure_ascii=False, default=str)
    else:
        serialized = json.dumps(sanitized, ensure_ascii=False, default=str)
    return _clean_text_preview(serialized, MAX_WORKFLOW_TRACE_PREVIEW_CHARS)


def _validate_inputs(
    raw_inputs: Any, input_node: WorkflowNode
) -> dict[str, Any]:
    if raw_inputs is None:
        inputs: dict[str, Any] = {}
    elif isinstance(raw_inputs, dict):
        inputs = dict(raw_inputs)
    else:
        raise WorkflowServiceError(
            'Workflow "inputs" must be a JSON object.',
            400,
            "INVALID_WORKFLOW_INPUT",
        )

    if len(inputs) > MAX_WORKFLOW_INPUT_KEYS:
        raise WorkflowServiceError(
            f'Workflow "inputs" cannot exceed {MAX_WORKFLOW_INPUT_KEYS} keys.',
            400,
            "INVALID_WORKFLOW_INPUT",
        )

    for key in inputs:
        if not isinstance(key, str) or not key.strip() or key in UNSAFE_SEGMENT_NAMES:
            raise WorkflowServiceError(
                f'Unsafe or invalid workflow input key "{key}".',
                400,
                "INVALID_WORKFLOW_INPUT",
            )

    try:
        serialized = json.dumps(inputs, ensure_ascii=False, default=str)
    except TypeError as exc:
        raise WorkflowServiceError(
            'Workflow "inputs" must be JSON-serializable.',
            400,
            "INVALID_WORKFLOW_INPUT",
        ) from exc

    if len(serialized) > MAX_WORKFLOW_INPUT_CHARS:
        raise WorkflowServiceError(
            f'Workflow "inputs" exceeds maximum serialized size of {MAX_WORKFLOW_INPUT_CHARS} characters.',
            400,
            "INVALID_WORKFLOW_INPUT",
        )

    req_fields = input_node.config.get("requiredFields") or []
    missing = [
        field
        for field in req_fields
        if field not in inputs
        or inputs[field] is None
        or (isinstance(inputs[field], str) and not inputs[field].strip())
    ]
    if missing:
        raise WorkflowServiceError(
            f'Missing required workflow input(s): {", ".join(missing)}.',
            400,
            "INVALID_WORKFLOW_INPUT",
        )

    return inputs


def _build_agent_metadata(payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "status": payload.get("status"),
        "model": payload.get("model"),
        "stepsExecuted": payload.get("stepsExecuted"),
        "totalToolCalls": payload.get("totalToolCalls"),
        "sourceReferences": list(payload.get("sourceReferences") or []),
        "trace": list(payload.get("trace") or []),
    }


def _collect_agent_sources(
    agent_result: dict[str, Any], collected: dict[str, dict[str, Any]]
) -> None:
    items = agent_result.get("sources")
    if not isinstance(items, list):
        return
    for item in items:
        if not isinstance(item, dict):
            continue
        chunk_id = str(item.get("chunkId") or "")
        doc_id = str(item.get("documentId") or "")
        key = chunk_id or f"{doc_id}:{item.get('chunkIndex', '')}"
        if not key or key == ":":
            continue
        collected[key] = {
            "chunkId": item.get("chunkId"),
            "documentId": item.get("documentId"),
            "filename": item.get("filename"),
            "chunkIndex": item.get("chunkIndex"),
            "score": item.get("score"),
            "reference": item.get("reference"),
        }


def _select_next_node(
    node: WorkflowNode,
    outgoing: dict[str, list[WorkflowEdge]],
    selected_branch: str | None,
) -> str | None:
    edges = outgoing.get(node.id, [])
    if node.type == "output":
        return None
    if node.type == "condition":
        for edge in edges:
            if edge.condition == selected_branch:
                return edge.target
        raise WorkflowServiceError(
            f'Condition node "{node.id}" has no outgoing edge for branch "{selected_branch}".',
            400,
            "INVALID_CONDITION_BRANCHES",
        )
    return edges[0].target if edges else None


async def run_workflow(
    raw_definition: Any,
    raw_inputs: Any = None,
    *,
    registry: ToolRegistry | None = None,
    agent_runner: AgentRunnerFn | None = None,
    verify_kb_fn: VerifyKbFn | None = None,
    max_executed_nodes: int = MAX_EXECUTED_NODES,
    max_duration_seconds: float = DEFAULT_WORKFLOW_DURATION_SECONDS,
    retry_backoff_seconds: float = DEFAULT_RETRY_BACKOFF_SECONDS,
) -> dict[str, Any]:
    """Validates and executes a bounded DAG workflow, returning outputs and execution trace."""
    if (
        isinstance(max_duration_seconds, bool)
        or not isinstance(max_duration_seconds, (int, float))
        or max_duration_seconds <= 0
        or max_duration_seconds > MAX_WORKFLOW_DURATION_SECONDS
    ):
        raise WorkflowServiceError(
            f"max_duration_seconds must be between 0 and {MAX_WORKFLOW_DURATION_SECONDS}.",
            400,
            "INVALID_WORKFLOW",
        )

    active_registry = registry or default_tool_registry
    validation = validate_workflow(raw_definition, registry=active_registry)
    definition = validation.definition

    node_map: dict[str, WorkflowNode] = {n.id: n for n in definition.nodes}
    outgoing: dict[str, list[WorkflowEdge]] = {n.id: [] for n in definition.nodes}
    for edge in definition.edges:
        outgoing[edge.source].append(edge)

    entry_node = node_map[definition.entry_node]
    inputs = _validate_inputs(raw_inputs, entry_node)

    if definition.knowledge_base_id is not None:
        kb_verifier = verify_kb_fn or get_knowledge_base
        await kb_verifier(definition.knowledge_base_id)

    tool_context = ToolExecutionContext(knowledge_base_id=definition.knowledge_base_id)
    run_agent_fn = agent_runner or run_agent

    started_at = time.monotonic()
    deadline = started_at + float(max_duration_seconds)

    node_outputs: dict[str, Any] = {}
    collected_sources: dict[str, dict[str, Any]] = {}
    trace: list[dict[str, Any]] = []
    final_output: dict[str, Any] | None = None
    overall_status = "completed"
    workflow_error: dict[str, str] | None = None

    current_node_id: str | None = definition.entry_node
    active_node: WorkflowNode | None = None
    agent_meta: dict[str, Any] | None = None
    active_node_started = 0.0
    active_attempt = 0
    active_input_summary: str | None = None

    try:
        async with asyncio.timeout(float(max_duration_seconds)):
            while current_node_id is not None:
                if len(trace) >= max_executed_nodes:
                    overall_status = "failed"
                    workflow_error = {
                        "code": "WORKFLOW_LIMIT_EXCEEDED",
                        "message": f"Workflow exceeded maximum of {max_executed_nodes} executed nodes.",
                    }
                    break

                node = node_map[current_node_id]
                active_node = node
                active_node_started = time.perf_counter()
                active_attempt = 1
                selected_branch: str | None = None
                agent_meta: dict[str, Any] | None = None

                if node.type == "input":
                    active_input_summary = f"keys={sorted(inputs.keys())}"
                    node_output: dict[str, Any] = dict(inputs)
                    node_outputs[node.id] = node_output
                    trace.append(
                        {
                            "nodeId": node.id,
                            "nodeType": node.type,
                            "status": "completed",
                            "attemptCount": 1,
                            "durationMs": max(0, int((time.perf_counter() - active_node_started) * 1000)),
                            "inputSummary": _clean_text_preview(
                                f"Workflow inputs: {', '.join(sorted(inputs.keys())) or 'none'}",
                                MAX_WORKFLOW_TRACE_PREVIEW_CHARS,
                            ),
                            "outputSummary": _clean_text_preview(
                                f"Loaded {len(inputs)} input field(s).",
                                MAX_WORKFLOW_TRACE_PREVIEW_CHARS,
                            ),
                            "selectedBranch": None,
                            "agentMetadata": None,
                            "error": None,
                        }
                    )
                    active_node = None
                    current_node_id = _select_next_node(node, outgoing, None)
                    continue

                if node.type == "condition":
                    try:
                        branch_bool, left_val, operator, right_val = evaluate_condition_node(
                            node.config,
                            inputs,
                            node_outputs,
                        )
                    except Exception as exc:
                        overall_status = "failed"
                        workflow_error = _sanitize_error(exc)
                        trace.append(
                            {
                                "nodeId": node.id,
                                "nodeType": node.type,
                                "status": "failed",
                                "attemptCount": 1,
                                "durationMs": max(0, int((time.perf_counter() - active_node_started) * 1000)),
                                "inputSummary": _safe_summary_payload(
                                    {"operator": node.config.get("operator")}
                                ),
                                "outputSummary": None,
                                "selectedBranch": None,
                                "agentMetadata": None,
                                "error": workflow_error,
                            }
                        )
                        active_node = None
                        break

                    selected_branch = "true" if branch_bool else "false"
                    node_outputs[node.id] = {
                        "result": branch_bool,
                        "branch": selected_branch,
                        "operator": operator,
                    }
                    trace.append(
                        {
                            "nodeId": node.id,
                            "nodeType": node.type,
                            "status": "completed",
                            "attemptCount": 1,
                            "durationMs": max(0, int((time.perf_counter() - active_node_started) * 1000)),
                            "inputSummary": _safe_summary_payload(
                                {"left": left_val, "operator": operator, "right": right_val}
                            ),
                            "outputSummary": f"Evaluated {operator} -> {selected_branch}",
                            "selectedBranch": selected_branch,
                            "agentMetadata": None,
                            "error": None,
                        }
                    )
                    active_node = None
                    current_node_id = _select_next_node(node, outgoing, selected_branch)
                    continue

                if node.type == "output":
                    try:
                        resolved_outputs = resolve_value(
                            node.config["outputs"],
                            inputs,
                            node_outputs,
                            allow_missing_leaf=False,
                        )
                    except Exception as exc:
                        overall_status = "failed"
                        workflow_error = _sanitize_error(exc)
                        trace.append(
                            {
                                "nodeId": node.id,
                                "nodeType": node.type,
                                "status": "failed",
                                "attemptCount": 1,
                                "durationMs": max(0, int((time.perf_counter() - active_node_started) * 1000)),
                                "inputSummary": _safe_summary_payload(
                                    {"outputKeys": list(node.config["outputs"].keys())}
                                ),
                                "outputSummary": None,
                                "selectedBranch": None,
                                "agentMetadata": None,
                                "error": workflow_error,
                            }
                        )
                        active_node = None
                        break

                    final_output = resolved_outputs
                    node_outputs[node.id] = resolved_outputs
                    trace.append(
                        {
                            "nodeId": node.id,
                            "nodeType": node.type,
                            "status": "completed",
                            "attemptCount": 1,
                            "durationMs": max(0, int((time.perf_counter() - active_node_started) * 1000)),
                            "inputSummary": _safe_summary_payload(
                                {"outputKeys": list(resolved_outputs.keys())}
                            ),
                            "outputSummary": _clean_text_preview(
                                f"Produced {len(resolved_outputs)} output field(s): {', '.join(resolved_outputs.keys())}",
                                MAX_WORKFLOW_TRACE_PREVIEW_CHARS,
                            ),
                            "selectedBranch": None,
                            "agentMetadata": None,
                            "error": None,
                        }
                    )
                    active_node = None
                    current_node_id = None
                    break

                # Tool or Agent node with bounded transient retries
                try:
                    if node.type == "tool":
                        tool_name = node.config["toolName"].strip()
                        resolved_args = resolve_value(
                            node.config.get("arguments") or {},
                            inputs,
                            node_outputs,
                            allow_missing_leaf=False,
                        )
                        active_input_summary = _safe_summary_payload(
                            {"toolName": tool_name, "arguments": resolved_args}
                        )
                    else:
                        resolved_task = resolve_value(
                            node.config["task"],
                            inputs,
                            node_outputs,
                            allow_missing_leaf=False,
                        )
                        if not isinstance(resolved_task, str) or not resolved_task.strip():
                            raise WorkflowServiceError(
                                f'Agent node "{node.id}" resolved to an empty task string.',
                                400,
                                "INVALID_WORKFLOW_INPUT",
                            )
                        agent_payload: dict[str, Any] = {"task": resolved_task.strip()}
                        if definition.knowledge_base_id is not None:
                            agent_payload["knowledgeBaseId"] = definition.knowledge_base_id
                        if node.config.get("maxSteps") is not None:
                            agent_payload["maxSteps"] = node.config["maxSteps"]
                        active_input_summary = _safe_summary_payload(agent_payload)
                except Exception as exc:
                    overall_status = "failed"
                    workflow_error = _sanitize_error(exc)
                    trace.append(
                        {
                            "nodeId": node.id,
                            "nodeType": node.type,
                            "status": "failed",
                            "attemptCount": 1,
                            "durationMs": max(0, int((time.perf_counter() - active_node_started) * 1000)),
                            "inputSummary": active_input_summary,
                            "outputSummary": None,
                            "selectedBranch": None,
                            "agentMetadata": None,
                            "error": workflow_error,
                        }
                    )
                    active_node = None
                    break

                max_attempts = 1 + node.retry.max_retries
                succeeded = False
                last_error: dict[str, str] | None = None

                for attempt in range(1, max_attempts + 1):
                    active_attempt = attempt
                    try:
                        if node.type == "tool":
                            node_res = await active_registry.execute(
                                tool_name,
                                resolved_args,
                                context=tool_context,
                            )
                            _collect_kb_sources(tool_name, node_res, collected_sources)
                        else:
                            remaining = deadline - time.monotonic()
                            if remaining <= 0:
                                raise TimeoutError("Workflow execution deadline exceeded.")
                            nested_budget = min(remaining, MAX_AGENT_DURATION_SECONDS)
                            if run_agent_fn is run_agent:
                                node_res = await run_agent_fn(
                                    agent_payload,
                                    registry=active_registry,
                                    verify_kb_fn=verify_kb_fn,
                                    max_duration_seconds=nested_budget,
                                )
                            elif "max_duration_seconds" in inspect.signature(run_agent_fn).parameters:
                                node_res = await run_agent_fn(
                                    agent_payload,
                                    max_duration_seconds=nested_budget,
                                )
                            else:
                                node_res = await run_agent_fn(agent_payload)

                            _collect_agent_sources(node_res, collected_sources)
                            agent_meta = _build_agent_metadata(node_res)

                            if node_res.get("status") != "completed":
                                if node_res.get("status") == "timed_out":
                                    if (deadline - time.monotonic()) <= 0:
                                        raise TimeoutError("Workflow execution deadline exceeded.")
                                    raise WorkflowServiceError(
                                        f'Agent node "{node.id}" exceeded its execution deadline before completing.',
                                        504,
                                        "AGENT_EXECUTION_TIMED_OUT",
                                    )
                                raise WorkflowServiceError(
                                    f'Agent node "{node.id}" ended with non-completed status "{node_res.get("status")}".',
                                    502,
                                    "AGENT_EXECUTION_INCOMPLETE",
                                )

                        node_outputs[node.id] = node_res
                        trace.append(
                            {
                                "nodeId": node.id,
                                "nodeType": node.type,
                                "status": "completed",
                                "attemptCount": attempt,
                                "durationMs": max(
                                    0,
                                    int((time.perf_counter() - active_node_started) * 1000),
                                ),
                                "inputSummary": active_input_summary,
                                "outputSummary": _safe_summary_payload(node_res),
                                "selectedBranch": None,
                                "agentMetadata": agent_meta,
                                "error": None,
                            }
                        )
                        succeeded = True
                        break
                    except Exception as exc:
                        partial_exec = getattr(exc, "partial_execution", None)
                        if isinstance(partial_exec, dict):
                            _collect_agent_sources(partial_exec, collected_sources)
                            agent_meta = _build_agent_metadata(partial_exec)

                        last_error = _sanitize_error(exc)
                        logger.warning(
                            "[Workflow] Node %s attempt %s/%s failed (%s)",
                            node.id,
                            attempt,
                            max_attempts,
                            last_error["code"],
                        )
                        partially_executed = (
                            isinstance(partial_exec, dict)
                            and int(partial_exec.get("totalToolCalls") or 0) > 0
                        )
                        can_retry = (
                            attempt < max_attempts
                            and _is_transient_failure(exc)
                            and not partially_executed
                            and time.monotonic() < deadline
                        )
                        if can_retry:
                            if retry_backoff_seconds > 0:
                                await asyncio.sleep(
                                    min(retry_backoff_seconds * attempt, max(0.01, deadline - time.monotonic()))
                                )
                            continue
                        break

                if not succeeded:
                    overall_status = "failed"
                    workflow_error = last_error or {
                        "code": "WORKFLOW_NODE_ERROR",
                        "message": f'Node "{node.id}" failed.',
                    }
                    trace.append(
                        {
                            "nodeId": node.id,
                            "nodeType": node.type,
                            "status": "failed",
                            "attemptCount": active_attempt,
                            "durationMs": max(
                                0,
                                int((time.perf_counter() - active_node_started) * 1000),
                            ),
                            "inputSummary": active_input_summary,
                            "outputSummary": None,
                            "selectedBranch": None,
                            "agentMetadata": agent_meta,
                            "error": workflow_error,
                        }
                    )
                    active_node = None
                    break

                active_node = None
                current_node_id = _select_next_node(node, outgoing, None)

    except TimeoutError:
        overall_status = "timed_out"
        workflow_error = {
            "code": "WORKFLOW_TIMEOUT",
            "message": f"Workflow execution exceeded deadline of {max_duration_seconds} seconds.",
        }
        if active_node is not None:
            trace.append(
                {
                    "nodeId": active_node.id,
                    "nodeType": active_node.type,
                    "status": "timed_out",
                    "attemptCount": max(1, active_attempt),
                    "durationMs": max(
                        0,
                        int((time.perf_counter() - active_node_started) * 1000),
                    ),
                    "inputSummary": active_input_summary,
                    "outputSummary": None,
                    "selectedBranch": None,
                    "agentMetadata": agent_meta,
                    "error": workflow_error,
                }
            )

    sources_list = list(collected_sources.values())
    source_refs: list[str] = []
    seen_refs: set[str] = set()
    for src in sources_list:
        ref = src.get("reference")
        if isinstance(ref, str) and ref and ref not in seen_refs:
            seen_refs.add(ref)
            source_refs.append(ref)

    total_duration_ms = max(0, int((time.monotonic() - started_at) * 1000))
    return {
        "status": overall_status,
        "workflowName": definition.name,
        "knowledgeBaseId": definition.knowledge_base_id,
        "finalOutput": final_output,
        "executedNodes": len(trace),
        "durationMs": total_duration_ms,
        "sources": sources_list,
        "sourceReferences": source_refs,
        "error": workflow_error,
        "trace": trace,
    }
