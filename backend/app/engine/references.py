from dataclasses import dataclass
import json
import re
from typing import Any, Literal
from .errors_helper import UNSAFE_SEGMENT_NAMES
from .models import WorkflowDefinition
from ..ai_core.errors import WorkflowServiceError

_SEGMENT_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
_TOKEN_RE = re.compile(r"\{\{(.*?)\}\}", re.DOTALL)


class _MissingSentinel:
    pass


MISSING_VALUE = _MissingSentinel()


@dataclass(frozen=True)
class ParsedReference:
    """Validated workflow data reference targeting workflow input or a prior node output."""

    path: str
    root: Literal["input", "nodes"]
    node_id: str | None
    segments: tuple[str, ...]


def parse_reference_path(raw_inner: str) -> ParsedReference:
    path = raw_inner.strip()
    if not path:
        raise WorkflowServiceError(
            "Workflow reference cannot be empty.",
            400,
            "INVALID_WORKFLOW_REFERENCE",
        )
    if "{{" in path or "}}" in path or re.search(r"\s", path):
        raise WorkflowServiceError(
            f'Invalid workflow reference syntax "{{{{{path}}}}}".',
            400,
            "INVALID_WORKFLOW_REFERENCE",
        )

    parts = path.split(".")
    for segment in parts:
        if not segment or not _SEGMENT_RE.match(segment):
            raise WorkflowServiceError(
                f'Invalid reference segment "{segment}" in "{{{{{path}}}}}".',
                400,
                "INVALID_WORKFLOW_REFERENCE",
            )
        if segment in UNSAFE_SEGMENT_NAMES:
            raise WorkflowServiceError(
                f'Unsafe reference segment "{segment}" is not allowed.',
                400,
                "INVALID_WORKFLOW_REFERENCE",
            )

    root = parts[0]
    if root == "input":
        if len(parts) < 2:
            raise WorkflowServiceError(
                'Input reference must specify a field path, e.g. "{{input.text}}".',
                400,
                "INVALID_WORKFLOW_REFERENCE",
            )
        return ParsedReference(
            path=path,
            root="input",
            node_id=None,
            segments=tuple(parts[1:]),
        )

    if root == "nodes":
        if len(parts) < 3 or parts[2] != "output":
            raise WorkflowServiceError(
                f'Node reference "{{{{{path}}}}}" must use "{{{{nodes.<nodeId>.output...}}}}" format.',
                400,
                "INVALID_WORKFLOW_REFERENCE",
            )
        return ParsedReference(
            path=path,
            root="nodes",
            node_id=parts[1],
            segments=tuple(parts[3:]),
        )

    raise WorkflowServiceError(
        f'Unsupported reference root "{root}" in "{{{{{path}}}}}". Use "input" or "nodes".',
        400,
        "INVALID_WORKFLOW_REFERENCE",
    )


def _scan_string_tokens(text: str) -> list[str | ParsedReference]:
    """Splits a string into literal segments and validated ParsedReference items."""
    tokens: list[str | ParsedReference] = []
    pos = 0
    for match in _TOKEN_RE.finditer(text):
        start, end = match.span()
        prefix = text[pos:start]
        if "{{" in prefix or "}}" in prefix:
            raise WorkflowServiceError(
                f'Malformed workflow reference braces in "{text[:80]}".',
                400,
                "INVALID_WORKFLOW_REFERENCE",
            )
        if prefix:
            tokens.append(prefix)
        tokens.append(parse_reference_path(match.group(1)))
        pos = end

    tail = text[pos:]
    if "{{" in tail or "}}" in tail:
        raise WorkflowServiceError(
            f'Malformed workflow reference braces in "{text[:80]}".',
            400,
            "INVALID_WORKFLOW_REFERENCE",
        )
    if tail:
        tokens.append(tail)
    return tokens


def extract_references_from_value(value: Any) -> list[ParsedReference]:
    """Recursively collects and validates all workflow references inside a value."""
    refs: list[ParsedReference] = []
    if isinstance(value, str):
        for token in _scan_string_tokens(value):
            if isinstance(token, ParsedReference):
                refs.append(token)
        return refs
    if isinstance(value, list):
        for item in value:
            refs.extend(extract_references_from_value(item))
        return refs
    if isinstance(value, dict):
        for val in value.values():
            refs.extend(extract_references_from_value(val))
        return refs
    return refs


def _traverse_path(
    base: Any,
    segments: tuple[str, ...],
    ref: ParsedReference,
    *,
    allow_missing_leaf: bool,
) -> Any:
    current = base
    for segment in segments:
        if isinstance(current, dict) and segment in current:
            current = current[segment]
        elif isinstance(current, list) and segment.isdigit():
            idx = int(segment)
            if 0 <= idx < len(current):
                current = current[idx]
            else:
                if allow_missing_leaf:
                    return MISSING_VALUE
                raise WorkflowServiceError(
                    f'Unresolved workflow reference "{{{{{ref.path}}}}}": index "{segment}" out of range.',
                    400,
                    "UNRESOLVED_WORKFLOW_REFERENCE",
                )
        else:
            if allow_missing_leaf:
                return MISSING_VALUE
            raise WorkflowServiceError(
                f'Unresolved workflow reference "{{{{{ref.path}}}}}": field "{segment}" not found.',
                400,
                "UNRESOLVED_WORKFLOW_REFERENCE",
            )
    return current


def resolve_single_reference(
    ref: ParsedReference,
    inputs: dict[str, Any],
    node_outputs: dict[str, Any],
    *,
    allow_missing_leaf: bool = False,
) -> Any:
    if ref.root == "input":
        return _traverse_path(
            inputs,
            ref.segments,
            ref,
            allow_missing_leaf=allow_missing_leaf,
        )

    assert ref.node_id is not None
    if ref.node_id not in node_outputs:
        raise WorkflowServiceError(
            f'Unresolved workflow reference "{{{{{ref.path}}}}}": node "{ref.node_id}" has no output.',
            400,
            "UNRESOLVED_WORKFLOW_REFERENCE",
        )
    return _traverse_path(
        node_outputs[ref.node_id],
        ref.segments,
        ref,
        allow_missing_leaf=allow_missing_leaf,
    )


def _to_safe_embedded_string(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    return json.dumps(value, ensure_ascii=False, default=str)


def resolve_value(
    value: Any,
    inputs: dict[str, Any],
    node_outputs: dict[str, Any],
    *,
    allow_missing_leaf: bool = False,
) -> Any:
    """Resolves typed exact references and embedded string references safely."""
    if isinstance(value, dict):
        return {
            key: resolve_value(
                val,
                inputs,
                node_outputs,
                allow_missing_leaf=allow_missing_leaf,
            )
            for key, val in value.items()
        }

    if isinstance(value, list):
        return [
            resolve_value(
                item,
                inputs,
                node_outputs,
                allow_missing_leaf=allow_missing_leaf,
            )
            for item in value
        ]

    if isinstance(value, str):
        tokens = _scan_string_tokens(value)
        if not tokens:
            return value
        if len(tokens) == 1 and isinstance(tokens[0], ParsedReference):
            # Exact single-reference string preserves original Python type.
            return resolve_single_reference(
                tokens[0],
                inputs,
                node_outputs,
                allow_missing_leaf=allow_missing_leaf,
            )

        rendered_parts: list[str] = []
        for token in tokens:
            if isinstance(token, str):
                rendered_parts.append(token)
            else:
                resolved = resolve_single_reference(
                    token,
                    inputs,
                    node_outputs,
                    allow_missing_leaf=False,
                )
                rendered_parts.append(_to_safe_embedded_string(resolved))
        return "".join(rendered_parts)

    return value


def compute_strict_predecessors(definition: WorkflowDefinition) -> dict[str, set[str]]:
    """Computes nodes guaranteed to precede each reachable node on every path from entry."""
    adjacency: dict[str, list[str]] = {node.id: [] for node in definition.nodes}
    predecessors: dict[str, list[str]] = {node.id: [] for node in definition.nodes}
    for edge in definition.edges:
        adjacency[edge.source].append(edge.target)
        predecessors[edge.target].append(edge.source)

    # Topological order on reachable subgraph from entry_node
    reachable: list[str] = []
    visited: set[str] = set()
    stack = [definition.entry_node]
    while stack:
        curr = stack.pop()
        if curr in visited:
            continue
        visited.add(curr)
        reachable.append(curr)
        for nxt in adjacency[curr]:
            if nxt not in visited:
                stack.append(nxt)

    # Kahn-style order over reachable nodes
    in_deg = {
        nid: sum(1 for p in predecessors[nid] if p in visited) for nid in visited
    }
    queue = [nid for nid, deg in in_deg.items() if deg == 0]
    topo_order: list[str] = []
    while queue:
        nid = queue.pop(0)
        topo_order.append(nid)
        for nxt in adjacency[nid]:
            if nxt in in_deg:
                in_deg[nxt] -= 1
                if in_deg[nxt] == 0:
                    queue.append(nxt)

    # Dominator set per node (excluding self for strict predecessor lookup)
    dominators: dict[str, set[str]] = {}
    for nid in topo_order:
        if nid == definition.entry_node:
            dominators[nid] = {nid}
            continue
        preds = [p for p in predecessors[nid] if p in dominators]
        if not preds:
            dominators[nid] = {nid}
        else:
            common = set.intersection(*(dominators[p] for p in preds))
            dominators[nid] = common | {nid}

    return {
        nid: (doms - {nid}) for nid, doms in dominators.items()
    }
