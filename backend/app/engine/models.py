from dataclasses import dataclass, field
from typing import Any, Literal

WorkflowNodeType = Literal["input", "tool", "agent", "agent_team", "condition", "output"]
SUPPORTED_NODE_TYPES: tuple[str, ...] = ("input", "tool", "agent", "agent_team", "condition", "output")

ConditionOperator = Literal[
    "equals",
    "not_equals",
    "greater_than",
    "greater_than_or_equal",
    "less_than",
    "less_than_or_equal",
    "contains",
    "exists",
]
SUPPORTED_CONDITION_OPERATORS: tuple[str, ...] = (
    "equals",
    "not_equals",
    "greater_than",
    "greater_than_or_equal",
    "less_than",
    "less_than_or_equal",
    "contains",
    "exists",
)

ConditionBranch = Literal["true", "false"]
SUPPORTED_BRANCHES: tuple[str, ...] = ("true", "false")

MAX_WORKFLOW_NAME_LENGTH = 120
MAX_WORKFLOW_DESCRIPTION_LENGTH = 1_000
MAX_WORKFLOW_NODES = 20
MAX_WORKFLOW_EDGES = 40
MAX_EXECUTED_NODES = 20
DEFAULT_NODE_RETRIES = 0
MAX_NODE_RETRIES = 2
DEFAULT_WORKFLOW_DURATION_SECONDS = 180.0
MAX_WORKFLOW_DURATION_SECONDS = 180.0
MAX_WORKFLOW_INPUT_KEYS = 50
MAX_WORKFLOW_INPUT_CHARS = 20_000
MAX_WORKFLOW_TRACE_PREVIEW_CHARS = 400
DEFAULT_RETRY_BACKOFF_SECONDS = 0.25


@dataclass(frozen=True)
class RetryPolicy:
    """Bounded per-node retry configuration for eligible transient failures."""

    max_retries: int = DEFAULT_NODE_RETRIES


@dataclass(frozen=True)
class WorkflowNode:
    """Typed node inside a workflow DAG."""

    id: str
    type: WorkflowNodeType
    config: dict[str, Any] = field(default_factory=dict)
    label: str | None = None
    position: dict[str, float] | None = None
    retry: RetryPolicy = field(default_factory=RetryPolicy)


@dataclass(frozen=True)
class WorkflowEdge:
    """Directed edge connecting two workflow nodes, optionally labeled true/false."""

    source: str
    target: str
    condition: ConditionBranch | None = None
    id: str | None = None


@dataclass(frozen=True)
class WorkflowDefinition:
    """Complete typed workflow DAG specification."""

    name: str
    entry_node: str
    nodes: tuple[WorkflowNode, ...]
    edges: tuple[WorkflowEdge, ...]
    description: str = ""
    knowledge_base_id: str | None = None


@dataclass(frozen=True)
class WorkflowValidationResult:
    """Normalized workflow definition produced by pre-execution validation."""

    valid: bool
    definition: WorkflowDefinition
    node_count: int
    edge_count: int
    reachable_nodes: tuple[str, ...]
    warnings: tuple[str, ...] = ()
