import re
from typing import Any
import uuid
from ..ai_core.agent_service import MAX_AGENT_STEPS_LIMIT, MAX_AGENT_TASK_LENGTH
from ..ai_core.agent_team_service import MAX_TEAM_TASK_LENGTH, validate_agent_team
from ..ai_core.builtin_tools import default_tool_registry
from ..ai_core.errors import AgentTeamServiceError, ToolRegistryError, WorkflowServiceError
from ..ai_core.tool_registry import ToolDefinition, ToolRegistry, _validate_property_value
from .errors_helper import UNSAFE_SEGMENT_NAMES
from .models import (
    DEFAULT_NODE_RETRIES,
    MAX_NODE_RETRIES,
    MAX_WORKFLOW_DESCRIPTION_LENGTH,
    MAX_WORKFLOW_EDGES,
    MAX_WORKFLOW_NAME_LENGTH,
    MAX_WORKFLOW_NODES,
    RetryPolicy,
    SUPPORTED_BRANCHES,
    SUPPORTED_CONDITION_OPERATORS,
    SUPPORTED_NODE_TYPES,
    WorkflowDefinition,
    WorkflowEdge,
    WorkflowNode,
    WorkflowValidationResult,
)
from .references import compute_strict_predecessors, extract_references_from_value

_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
_ALLOWED_DEF_KEYS = frozenset(
    {"name", "description", "entryNode", "knowledgeBaseId", "nodes", "edges"}
)
_ALLOWED_NODE_KEYS = frozenset({"id", "type", "config", "label", "position", "retry"})
_ALLOWED_EDGE_KEYS = frozenset({"id", "source", "target", "condition"})
_ALLOWED_INPUT_CONFIG_KEYS = frozenset({"requiredFields", "description"})
_ALLOWED_TOOL_CONFIG_KEYS = frozenset({"toolName", "arguments"})
_ALLOWED_AGENT_CONFIG_KEYS = frozenset({"task", "maxSteps"})
_ALLOWED_AGENT_TEAM_CONFIG_KEYS = frozenset({"team", "task"})
_ALLOWED_CONDITION_CONFIG_KEYS = frozenset({"left", "operator", "right"})
_ALLOWED_OUTPUT_CONFIG_KEYS = frozenset({"outputs"})


def _is_strict_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _parse_retry_policy(raw_retry: Any, node_id: str, node_type: str) -> RetryPolicy:
    if raw_retry is None:
        return RetryPolicy(max_retries=DEFAULT_NODE_RETRIES)

    if node_type not in ("tool", "agent", "agent_team"):
        raise WorkflowServiceError(
            f'Node "{node_id}" of type "{node_type}" does not support retry policies.',
            400,
            "INVALID_WORKFLOW",
        )
    if not isinstance(raw_retry, dict):
        raise WorkflowServiceError(
            f'Retry policy on node "{node_id}" must be an object.',
            400,
            "INVALID_WORKFLOW",
        )
    unknown = [k for k in raw_retry if k != "maxRetries"]
    if unknown:
        raise WorkflowServiceError(
            f'Unsupported retry policy field(s) on node "{node_id}": {", ".join(unknown)}.',
            400,
            "INVALID_WORKFLOW",
        )
    max_retries = raw_retry.get("maxRetries", DEFAULT_NODE_RETRIES)
    if not _is_strict_int(max_retries) or max_retries < 0 or max_retries > MAX_NODE_RETRIES:
        raise WorkflowServiceError(
            f'Node "{node_id}" retry.maxRetries must be an integer between 0 and {MAX_NODE_RETRIES}.',
            400,
            "INVALID_WORKFLOW",
        )
    return RetryPolicy(max_retries=max_retries)


def _parse_position(raw_pos: Any, node_id: str) -> dict[str, float] | None:
    if raw_pos is None:
        return None
    if not isinstance(raw_pos, dict) or set(raw_pos.keys()) != {"x", "y"}:
        raise WorkflowServiceError(
            f'Node "{node_id}" position must contain numeric "x" and "y" coordinates.',
            400,
            "INVALID_WORKFLOW",
        )
    x = raw_pos["x"]
    y = raw_pos["y"]
    if (
        isinstance(x, bool)
        or isinstance(y, bool)
        or not isinstance(x, (int, float))
        or not isinstance(y, (int, float))
    ):
        raise WorkflowServiceError(
            f'Node "{node_id}" position coordinates must be numeric.',
            400,
            "INVALID_WORKFLOW",
        )
    return {"x": float(x), "y": float(y)}


def _validate_tool_config(
    node_id: str, config: dict[str, Any], workflow_kb_id: str | None, registry: ToolRegistry
) -> None:
    unknown = [k for k in config if k not in _ALLOWED_TOOL_CONFIG_KEYS]
    if unknown:
        raise WorkflowServiceError(
            f'Unsupported config key(s) on tool node "{node_id}": {", ".join(unknown)}.',
            400,
            "INVALID_WORKFLOW",
        )

    tool_name = config.get("toolName")
    if not isinstance(tool_name, str) or not tool_name.strip():
        raise WorkflowServiceError(
            f'Tool node "{node_id}" must specify a valid "toolName".',
            400,
            "INVALID_WORKFLOW",
        )
    tool_name = tool_name.strip()

    try:
        tool: ToolDefinition = registry.get(tool_name)
    except ToolRegistryError as exc:
        raise WorkflowServiceError(
            f'Tool node "{node_id}" references unregistered tool "{tool_name}".',
            400,
            "UNKNOWN_TOOL",
        ) from exc

    if tool.requires_knowledge_base and not workflow_kb_id:
        raise WorkflowServiceError(
            f'Tool node "{node_id}" ("{tool_name}") requires a workflow-level "knowledgeBaseId".',
            400,
            "KNOWLEDGE_BASE_SCOPE_REQUIRED",
        )

    raw_args = config.get("arguments")
    if raw_args is None:
        raw_args = {}
    if not isinstance(raw_args, dict):
        raise WorkflowServiceError(
            f'Tool node "{node_id}" config.arguments must be a JSON object.',
            400,
            "INVALID_WORKFLOW",
        )

    schema = tool.input_schema
    properties: dict[str, Any] = schema.get("properties", {})
    required: list[str] = list(schema.get("required", []))

    if schema.get("additionalProperties", True) is False:
        bad_args = [k for k in raw_args if k not in properties]
        if bad_args:
            raise WorkflowServiceError(
                f'Tool node "{node_id}" supplies unsupported argument(s) for "{tool_name}": {", ".join(bad_args)}.',
                400,
                "INVALID_WORKFLOW",
            )

    missing_args = [req for req in required if req not in raw_args or raw_args[req] is None]
    if missing_args:
        raise WorkflowServiceError(
            f'Tool node "{node_id}" is missing required argument(s) for "{tool_name}": {", ".join(missing_args)}.',
            400,
            "INVALID_WORKFLOW",
        )

    for arg_name, arg_val in raw_args.items():
        if arg_val is None or arg_name not in properties:
            continue
        # Validate literal arguments immediately; dynamic {{...}} values are validated at runtime.
        refs = extract_references_from_value(arg_val)
        if not refs:
            try:
                _validate_property_value(arg_name, arg_val, properties[arg_name])
            except ToolRegistryError as exc:
                raise WorkflowServiceError(
                    f'Tool node "{node_id}": {exc.message}',
                    400,
                    "INVALID_WORKFLOW",
                ) from exc


def _validate_node_config(
    node: WorkflowNode,
    workflow_kb_id: str | None,
    registry: ToolRegistry,
) -> None:
    cfg = node.config
    if node.type == "input":
        unknown = [k for k in cfg if k not in _ALLOWED_INPUT_CONFIG_KEYS]
        if unknown:
            raise WorkflowServiceError(
                f'Unsupported config key(s) on input node "{node.id}": {", ".join(unknown)}.',
                400,
                "INVALID_WORKFLOW",
            )
        req_fields = cfg.get("requiredFields")
        if req_fields is not None:
            if not isinstance(req_fields, list) or not all(
                isinstance(f, str) and f.strip() and f.strip() not in UNSAFE_SEGMENT_NAMES
                for f in req_fields
            ):
                raise WorkflowServiceError(
                    f'Input node "{node.id}" requiredFields must be a list of valid field names.',
                    400,
                    "INVALID_WORKFLOW",
                )
        return

    if node.type == "tool":
        _validate_tool_config(node.id, cfg, workflow_kb_id, registry)
        return

    if node.type == "agent":
        if "knowledgeBaseId" in cfg:
            raise WorkflowServiceError(
                f'Agent node "{node.id}" cannot override workflow-level "knowledgeBaseId".',
                400,
                "INVALID_WORKFLOW",
            )
        unknown = [k for k in cfg if k not in _ALLOWED_AGENT_CONFIG_KEYS]
        if unknown:
            raise WorkflowServiceError(
                f'Unsupported config key(s) on agent node "{node.id}": {", ".join(unknown)}.',
                400,
                "INVALID_WORKFLOW",
            )
        task = cfg.get("task")
        if not isinstance(task, str) or not task.strip():
            raise WorkflowServiceError(
                f'Agent node "{node.id}" must define a non-empty string "task".',
                400,
                "INVALID_WORKFLOW",
            )
        if len(task.strip()) > MAX_AGENT_TASK_LENGTH:
            raise WorkflowServiceError(
                f'Agent node "{node.id}" task exceeds {MAX_AGENT_TASK_LENGTH} characters.',
                400,
                "INVALID_WORKFLOW",
            )
        max_steps = cfg.get("maxSteps")
        if max_steps is not None and (
            not _is_strict_int(max_steps)
            or max_steps < 1
            or max_steps > MAX_AGENT_STEPS_LIMIT
        ):
            raise WorkflowServiceError(
                f'Agent node "{node.id}" maxSteps must be an integer between 1 and {MAX_AGENT_STEPS_LIMIT}.',
                400,
                "INVALID_WORKFLOW",
            )
        return

    if node.type == "agent_team":
        if "knowledgeBaseId" in cfg:
            raise WorkflowServiceError(
                f'Agent team node "{node.id}" cannot override workflow-level "knowledgeBaseId".',
                400,
                "INVALID_WORKFLOW",
            )
        unknown = [k for k in cfg if k not in _ALLOWED_AGENT_TEAM_CONFIG_KEYS]
        if unknown:
            raise WorkflowServiceError(
                f'Unsupported config key(s) on agent_team node "{node.id}": {", ".join(unknown)}.',
                400,
                "INVALID_WORKFLOW",
            )
        task = cfg.get("task")
        if not isinstance(task, str) or not task.strip():
            raise WorkflowServiceError(
                f'Agent team node "{node.id}" must define a non-empty string "task".',
                400,
                "INVALID_WORKFLOW",
            )
        if not extract_references_from_value(task) and len(task.strip()) > MAX_TEAM_TASK_LENGTH:
            raise WorkflowServiceError(
                f'Agent team node "{node.id}" task exceeds {MAX_TEAM_TASK_LENGTH} characters.',
                400,
                "INVALID_WORKFLOW",
            )

        raw_team = cfg.get("team")
        if not isinstance(raw_team, dict):
            raise WorkflowServiceError(
                f'Agent team node "{node.id}" must define a "team" object.',
                400,
                "INVALID_WORKFLOW",
            )
        if "knowledgeBaseId" in raw_team and raw_team.get("knowledgeBaseId") is not None:
            raw_team_kb = raw_team.get("knowledgeBaseId")
            try:
                normalized_team_kb = str(uuid.UUID(str(raw_team_kb).strip()))
            except ValueError as exc:
                raise WorkflowServiceError(
                    f'Agent team node "{node.id}" contains invalid "knowledgeBaseId".',
                    400,
                    "INVALID_WORKFLOW",
                ) from exc
            if workflow_kb_id is None or normalized_team_kb != workflow_kb_id:
                raise WorkflowServiceError(
                    f'Agent team node "{node.id}" cannot override workflow-level "knowledgeBaseId".',
                    400,
                    "INVALID_WORKFLOW",
                )

        scoped_team = {**raw_team}
        if workflow_kb_id is not None:
            scoped_team["knowledgeBaseId"] = workflow_kb_id
        else:
            scoped_team.pop("knowledgeBaseId", None)

        try:
            validate_agent_team(scoped_team, registry=registry)
        except AgentTeamServiceError as exc:
            raise WorkflowServiceError(
                f'Agent team node "{node.id}": {exc.message}',
                400,
                exc.code,
            ) from exc
        return

    if node.type == "condition":
        unknown = [k for k in cfg if k not in _ALLOWED_CONDITION_CONFIG_KEYS]
        if unknown:
            raise WorkflowServiceError(
                f'Unsupported config key(s) on condition node "{node.id}": {", ".join(unknown)}.',
                400,
                "INVALID_WORKFLOW",
            )
        if "left" not in cfg:
            raise WorkflowServiceError(
                f'Condition node "{node.id}" must specify a "left" operand.',
                400,
                "INVALID_WORKFLOW",
            )
        operator = cfg.get("operator")
        if not isinstance(operator, str) or operator not in SUPPORTED_CONDITION_OPERATORS:
            raise WorkflowServiceError(
                f'Condition node "{node.id}" uses unsupported operator "{operator}".',
                400,
                "INVALID_WORKFLOW",
            )
        if operator != "exists" and "right" not in cfg:
            raise WorkflowServiceError(
                f'Condition node "{node.id}" with operator "{operator}" requires a "right" operand.',
                400,
                "INVALID_WORKFLOW",
            )
        return

    if node.type == "output":
        unknown = [k for k in cfg if k not in _ALLOWED_OUTPUT_CONFIG_KEYS]
        if unknown:
            raise WorkflowServiceError(
                f'Unsupported config key(s) on output node "{node.id}": {", ".join(unknown)}.',
                400,
                "INVALID_WORKFLOW",
            )
        outputs = cfg.get("outputs")
        if not isinstance(outputs, dict) or len(outputs) == 0:
            raise WorkflowServiceError(
                f'Output node "{node.id}" must specify a non-empty "outputs" object.',
                400,
                "INVALID_WORKFLOW",
            )
        for out_key in outputs:
            if not isinstance(out_key, str) or not out_key.strip() or out_key in UNSAFE_SEGMENT_NAMES:
                raise WorkflowServiceError(
                    f'Output node "{node.id}" contains invalid output field name "{out_key}".',
                    400,
                    "INVALID_WORKFLOW",
                )
        return


def _parse_workflow_definition(raw_def: Any) -> WorkflowDefinition:
    if isinstance(raw_def, WorkflowDefinition):
        return raw_def
    if not isinstance(raw_def, dict):
        raise WorkflowServiceError(
            "Workflow definition must be a JSON object.",
            400,
            "INVALID_WORKFLOW",
        )

    unknown_top = [k for k in raw_def if k not in _ALLOWED_DEF_KEYS]
    if unknown_top:
        raise WorkflowServiceError(
            f'Unsupported workflow property(s): {", ".join(unknown_top)}.',
            400,
            "INVALID_WORKFLOW",
        )

    raw_name = raw_def.get("name")
    if not isinstance(raw_name, str) or not raw_name.strip():
        raise WorkflowServiceError(
            'Workflow "name" must be a non-empty string.',
            400,
            "INVALID_WORKFLOW",
        )
    name = raw_name.strip()
    if len(name) > MAX_WORKFLOW_NAME_LENGTH:
        raise WorkflowServiceError(
            f'Workflow "name" exceeds {MAX_WORKFLOW_NAME_LENGTH} characters.',
            400,
            "INVALID_WORKFLOW",
        )

    raw_desc = raw_def.get("description", "")
    if raw_desc is None:
        description = ""
    elif isinstance(raw_desc, str):
        description = raw_desc.strip()
        if len(description) > MAX_WORKFLOW_DESCRIPTION_LENGTH:
            raise WorkflowServiceError(
                f'Workflow "description" exceeds {MAX_WORKFLOW_DESCRIPTION_LENGTH} characters.',
                400,
                "INVALID_WORKFLOW",
            )
    else:
        raise WorkflowServiceError(
            'Workflow "description" must be a string.',
            400,
            "INVALID_WORKFLOW",
        )

    raw_kb_id = raw_def.get("knowledgeBaseId")
    kb_uuid: str | None = None
    if raw_kb_id is not None:
        if not isinstance(raw_kb_id, str) or not raw_kb_id.strip():
            raise WorkflowServiceError(
                'Workflow "knowledgeBaseId" must be a valid UUID string.',
                400,
                "INVALID_WORKFLOW",
            )
        try:
            kb_uuid = str(uuid.UUID(raw_kb_id.strip()))
        except ValueError as exc:
            raise WorkflowServiceError(
                'Workflow "knowledgeBaseId" must be a valid UUID.',
                400,
                "INVALID_WORKFLOW",
            ) from exc

    raw_entry = raw_def.get("entryNode")
    if not isinstance(raw_entry, str) or not raw_entry.strip():
        raise WorkflowServiceError(
            'Workflow must declare a unique "entryNode" ID.',
            400,
            "MISSING_ENTRY_NODE",
        )
    entry_node = raw_entry.strip()

    raw_nodes = raw_def.get("nodes")
    if not isinstance(raw_nodes, list) or len(raw_nodes) == 0:
        raise WorkflowServiceError(
            'Workflow "nodes" must be a non-empty list.',
            400,
            "INVALID_WORKFLOW",
        )
    if len(raw_nodes) > MAX_WORKFLOW_NODES:
        raise WorkflowServiceError(
            f"Workflow exceeds maximum of {MAX_WORKFLOW_NODES} nodes.",
            400,
            "WORKFLOW_LIMIT_EXCEEDED",
        )

    raw_edges = raw_def.get("edges")
    if not isinstance(raw_edges, list):
        raise WorkflowServiceError(
            'Workflow "edges" must be a list.',
            400,
            "INVALID_WORKFLOW",
        )
    if len(raw_edges) > MAX_WORKFLOW_EDGES:
        raise WorkflowServiceError(
            f"Workflow exceeds maximum of {MAX_WORKFLOW_EDGES} edges.",
            400,
            "WORKFLOW_LIMIT_EXCEEDED",
        )

    parsed_nodes: list[WorkflowNode] = []
    seen_ids: set[str] = set()
    for idx, item in enumerate(raw_nodes):
        if not isinstance(item, dict):
            raise WorkflowServiceError(
                f"Workflow node at index {idx} must be an object.",
                400,
                "INVALID_WORKFLOW",
            )
        unknown_n = [k for k in item if k not in _ALLOWED_NODE_KEYS]
        if unknown_n:
            raise WorkflowServiceError(
                f'Unsupported property(s) on node at index {idx}: {", ".join(unknown_n)}.',
                400,
                "INVALID_WORKFLOW",
            )
        raw_id = item.get("id")
        if not isinstance(raw_id, str) or not _ID_RE.match(raw_id.strip()):
            raise WorkflowServiceError(
                f'Invalid node ID at index {idx}. Use 1-64 alphanumeric, "_" or "-" characters.',
                400,
                "INVALID_WORKFLOW",
            )
        node_id = raw_id.strip()
        if node_id in seen_ids:
            raise WorkflowServiceError(
                f'Duplicate node ID "{node_id}" is not allowed.',
                400,
                "DUPLICATE_NODE_ID",
            )
        seen_ids.add(node_id)

        node_type = item.get("type")
        if not isinstance(node_type, str) or node_type not in SUPPORTED_NODE_TYPES:
            raise WorkflowServiceError(
                f'Node "{node_id}" has unsupported type "{node_type}".',
                400,
                "UNSUPPORTED_NODE_TYPE",
            )

        raw_cfg = item.get("config")
        if raw_cfg is None:
            cfg: dict[str, Any] = {}
        elif isinstance(raw_cfg, dict):
            cfg = raw_cfg
        else:
            raise WorkflowServiceError(
                f'Node "{node_id}" config must be an object.',
                400,
                "INVALID_WORKFLOW",
            )

        label = item.get("label")
        if label is not None and not isinstance(label, str):
            raise WorkflowServiceError(
                f'Node "{node_id}" label must be a string.',
                400,
                "INVALID_WORKFLOW",
            )

        retry_policy = _parse_retry_policy(item.get("retry"), node_id, node_type)
        position = _parse_position(item.get("position"), node_id)

        parsed_nodes.append(
            WorkflowNode(
                id=node_id,
                type=node_type,  # type: ignore[arg-type]
                config=cfg,
                label=label.strip() if isinstance(label, str) else None,
                position=position,
                retry=retry_policy,
            )
        )

    parsed_edges: list[WorkflowEdge] = []
    for idx, edge_item in enumerate(raw_edges):
        if not isinstance(edge_item, dict):
            raise WorkflowServiceError(
                f"Workflow edge at index {idx} must be an object.",
                400,
                "INVALID_WORKFLOW_EDGE",
            )
        unknown_e = [k for k in edge_item if k not in _ALLOWED_EDGE_KEYS]
        if unknown_e:
            raise WorkflowServiceError(
                f'Unsupported property(s) on edge at index {idx}: {", ".join(unknown_e)}.',
                400,
                "INVALID_WORKFLOW_EDGE",
            )
        src = edge_item.get("source")
        tgt = edge_item.get("target")
        if not isinstance(src, str) or not src.strip() or not isinstance(tgt, str) or not tgt.strip():
            raise WorkflowServiceError(
                f"Edge at index {idx} must define string source and target node IDs.",
                400,
                "INVALID_WORKFLOW_EDGE",
            )
        cond = edge_item.get("condition")
        if cond is not None and (not isinstance(cond, str) or cond not in SUPPORTED_BRANCHES):
            raise WorkflowServiceError(
                f'Edge at index {idx} has invalid condition "{cond}". Allowed: true, false.',
                400,
                "INVALID_WORKFLOW_EDGE",
            )
        edge_id = edge_item.get("id")
        if edge_id is not None and not isinstance(edge_id, str):
            raise WorkflowServiceError(
                f"Edge at index {idx} id must be a string.",
                400,
                "INVALID_WORKFLOW_EDGE",
            )

        parsed_edges.append(
            WorkflowEdge(
                source=src.strip(),
                target=tgt.strip(),
                condition=cond,  # type: ignore[arg-type]
                id=edge_id.strip() if isinstance(edge_id, str) else None,
            )
        )

    return WorkflowDefinition(
        name=name,
        description=description,
        entry_node=entry_node,
        knowledge_base_id=kb_uuid,
        nodes=tuple(parsed_nodes),
        edges=tuple(parsed_edges),
    )


def validate_workflow(
    raw_definition: Any,
    *,
    registry: ToolRegistry | None = None,
) -> WorkflowValidationResult:
    """Validates workflow DAG structure, node configs, branching, and data references."""
    active_registry = registry or default_tool_registry
    definition = _parse_workflow_definition(raw_definition)
    node_map: dict[str, WorkflowNode] = {node.id: node for node in definition.nodes}

    # Verify entry/input and output node cardinality
    input_nodes = [node for node in definition.nodes if node.type == "input"]
    if len(input_nodes) == 0:
        raise WorkflowServiceError(
            'Workflow must contain exactly one "input" entry node.',
            400,
            "MISSING_ENTRY_NODE",
        )
    if len(input_nodes) > 1:
        raise WorkflowServiceError(
            'Workflow cannot contain multiple "input" entry nodes.',
            400,
            "MULTIPLE_ENTRY_NODES",
        )

    if definition.entry_node not in node_map:
        raise WorkflowServiceError(
            f'Declared entryNode "{definition.entry_node}" does not exist in nodes.',
            400,
            "INVALID_ENTRY_NODE",
        )
    if node_map[definition.entry_node].type != "input":
        raise WorkflowServiceError(
            f'Declared entryNode "{definition.entry_node}" must have type "input".',
            400,
            "INVALID_ENTRY_NODE",
        )

    output_nodes = [node for node in definition.nodes if node.type == "output"]
    if not output_nodes:
        raise WorkflowServiceError(
            'Workflow must contain at least one "output" node.',
            400,
            "MISSING_OUTPUT_NODE",
        )

    # Validate edge topology and prevent parallel fan-out / duplicate / invalid branches
    outgoing: dict[str, list[WorkflowEdge]] = {node.id: [] for node in definition.nodes}
    seen_edges: set[tuple[str, str, str | None]] = set()

    for edge in definition.edges:
        if edge.source not in node_map:
            raise WorkflowServiceError(
                f'Edge references unknown source node "{edge.source}".',
                400,
                "INVALID_WORKFLOW_EDGE",
            )
        if edge.target not in node_map:
            raise WorkflowServiceError(
                f'Edge references unknown target node "{edge.target}".',
                400,
                "INVALID_WORKFLOW_EDGE",
            )
        if edge.source == edge.target:
            raise WorkflowServiceError(
                f'Self-loop edge on node "{edge.source}" is not allowed.',
                400,
                "WORKFLOW_CYCLE_DETECTED",
            )
        if edge.target == definition.entry_node:
            raise WorkflowServiceError(
                f'Entry node "{definition.entry_node}" cannot have incoming edges.',
                400,
                "INVALID_WORKFLOW_EDGE",
            )
        sig = (edge.source, edge.target, edge.condition)
        if sig in seen_edges:
            raise WorkflowServiceError(
                f'Duplicate edge from "{edge.source}" to "{edge.target}".',
                400,
                "INVALID_WORKFLOW_EDGE",
            )
        seen_edges.add(sig)
        outgoing[edge.source].append(edge)

    for node in definition.nodes:
        out_edges = outgoing[node.id]
        if node.type == "output":
            if out_edges:
                raise WorkflowServiceError(
                    f'Output node "{node.id}" cannot have outgoing edges.',
                    400,
                    "INVALID_WORKFLOW_EDGE",
                )
        elif node.type == "condition":
            if len(out_edges) != 2:
                raise WorkflowServiceError(
                    f'Condition node "{node.id}" must have exactly two outgoing edges ("true" and "false").',
                    400,
                    "INVALID_CONDITION_BRANCHES",
                )
            branches = {edge.condition for edge in out_edges}
            if branches != {"true", "false"}:
                raise WorkflowServiceError(
                    f'Condition node "{node.id}" outgoing edges must specify conditions "true" and "false".',
                    400,
                    "INVALID_CONDITION_BRANCHES",
                )
        else:
            if len(out_edges) != 1:
                raise WorkflowServiceError(
                    f'Node "{node.id}" ({node.type}) must have exactly 1 outgoing edge.',
                    400,
                    "INVALID_WORKFLOW_EDGE",
                )
            if out_edges[0].condition is not None:
                raise WorkflowServiceError(
                    f'Non-condition node "{node.id}" cannot define branch conditions on its outgoing edge.',
                    400,
                    "INVALID_WORKFLOW_EDGE",
                )

    # Cycle detection across all nodes via 3-color DFS (0=unvisited, 1=visiting, 2=done)
    color: dict[str, int] = {node.id: 0 for node in definition.nodes}

    def dfs_cycle(curr: str) -> None:
        color[curr] = 1
        for edge in outgoing[curr]:
            nxt = edge.target
            if color[nxt] == 1:
                raise WorkflowServiceError(
                    f'Workflow contains a cycle involving node "{nxt}".',
                    400,
                    "WORKFLOW_CYCLE_DETECTED",
                )
            if color[nxt] == 0:
                dfs_cycle(nxt)
        color[curr] = 2

    for node in definition.nodes:
        if color[node.id] == 0:
            dfs_cycle(node.id)

    # Reachability from entry_node
    reachable: list[str] = []
    visited: set[str] = set()
    queue = [definition.entry_node]
    while queue:
        curr = queue.pop(0)
        if curr in visited:
            continue
        visited.add(curr)
        reachable.append(curr)
        for edge in outgoing[curr]:
            if edge.target not in visited:
                queue.append(edge.target)

    unreachable = [node.id for node in definition.nodes if node.id not in visited]
    if unreachable:
        raise WorkflowServiceError(
            f'Workflow contains unreachable node(s): {", ".join(unreachable)}.',
            400,
            "UNREACHABLE_WORKFLOW_NODE",
        )

    # Validate node configurations and static data references
    strict_preds = compute_strict_predecessors(definition)

    for node in definition.nodes:
        _validate_node_config(node, definition.knowledge_base_id, active_registry)

        refs = extract_references_from_value(node.config)
        for ref in refs:
            if ref.root == "nodes":
                assert ref.node_id is not None
                if ref.node_id not in node_map:
                    raise WorkflowServiceError(
                        f'Node "{node.id}" references unknown node "{ref.node_id}".',
                        400,
                        "INVALID_WORKFLOW_REFERENCE",
                    )
                if ref.node_id == node.id:
                    raise WorkflowServiceError(
                        f'Node "{node.id}" cannot reference its own output.',
                        400,
                        "INVALID_WORKFLOW_REFERENCE",
                    )
                if ref.node_id not in strict_preds.get(node.id, set()):
                    raise WorkflowServiceError(
                        f'Node "{node.id}" references "{{{{{ref.path}}}}}", but node "{ref.node_id}" does not precede it on all execution paths.',
                        400,
                        "INVALID_WORKFLOW_REFERENCE",
                    )

    return WorkflowValidationResult(
        valid=True,
        definition=definition,
        node_count=len(definition.nodes),
        edge_count=len(definition.edges),
        reachable_nodes=tuple(reachable),
    )
