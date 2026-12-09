import math
from typing import Any
from ..ai_core.errors import WorkflowServiceError
from .models import ConditionOperator, SUPPORTED_CONDITION_OPERATORS
from .references import MISSING_VALUE, resolve_value


def _is_finite_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def _safe_equals(left: Any, right: Any) -> bool:
    # Guard against Python's bool == int quirk (True == 1, False == 0).
    if isinstance(left, bool) != isinstance(right, bool):
        return False
    if _is_finite_number(left) and _is_finite_number(right):
        return float(left) == float(right)
    return left == right


def evaluate_condition(
    left: Any,
    operator: str,
    right: Any = None,
) -> bool:
    """Evaluates a deterministic workflow branching condition without AI calls."""
    if operator not in SUPPORTED_CONDITION_OPERATORS:
        raise WorkflowServiceError(
            f'Unsupported condition operator "{operator}".',
            400,
            "INVALID_WORKFLOW",
        )

    if operator == "exists":
        if left is MISSING_VALUE or left is None:
            return False
        if isinstance(left, str):
            return len(left.strip()) > 0
        return True

    if left is MISSING_VALUE:
        raise WorkflowServiceError(
            'Condition left operand could not be resolved.',
            400,
            "UNRESOLVED_WORKFLOW_REFERENCE",
        )

    if operator == "equals":
        return _safe_equals(left, right)

    if operator == "not_equals":
        return not _safe_equals(left, right)

    if operator in (
        "greater_than",
        "greater_than_or_equal",
        "less_than",
        "less_than_or_equal",
    ):
        if not _is_finite_number(left) or not _is_finite_number(right):
            raise WorkflowServiceError(
                f'Condition operator "{operator}" requires finite numeric operands.',
                400,
                "WORKFLOW_CONDITION_ERROR",
            )
        left_num = float(left)
        right_num = float(right)
        if operator == "greater_than":
            return left_num > right_num
        if operator == "greater_than_or_equal":
            return left_num >= right_num
        if operator == "less_than":
            return left_num < right_num
        return left_num <= right_num

    if operator == "contains":
        if isinstance(left, str):
            if not isinstance(right, str):
                raise WorkflowServiceError(
                    'Condition operator "contains" on a string requires a string right operand.',
                    400,
                    "WORKFLOW_CONDITION_ERROR",
                )
            return right in left
        if isinstance(left, (list, tuple)):
            return any(_safe_equals(item, right) for item in left)
        if isinstance(left, dict):
            if not isinstance(right, str):
                raise WorkflowServiceError(
                    'Condition operator "contains" on an object requires a string key.',
                    400,
                    "WORKFLOW_CONDITION_ERROR",
                )
            return right in left
        raise WorkflowServiceError(
            'Condition operator "contains" requires left operand to be a string, list, or object.',
            400,
            "WORKFLOW_CONDITION_ERROR",
        )

    raise WorkflowServiceError(
        f'Unsupported condition operator "{operator}".',
        400,
        "INVALID_WORKFLOW",
    )


def evaluate_condition_node(
    config: dict[str, Any],
    inputs: dict[str, Any],
    node_outputs: dict[str, Any],
) -> tuple[bool, Any, str, Any]:
    """Resolves condition operands and returns (branch_bool, left_val, operator, right_val)."""
    operator: ConditionOperator = config["operator"]
    allow_missing = operator == "exists"
    left_val = resolve_value(
        config["left"],
        inputs,
        node_outputs,
        allow_missing_leaf=allow_missing,
    )
    right_val = (
        None
        if operator == "exists"
        else resolve_value(
            config.get("right"),
            inputs,
            node_outputs,
            allow_missing_leaf=False,
        )
    )
    outcome = evaluate_condition(left_val, operator, right_val)
    return outcome, left_val, operator, right_val
