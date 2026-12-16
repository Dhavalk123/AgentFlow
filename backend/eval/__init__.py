"""AgentFlow lightweight evaluation package for offline and opt-in live checks."""

from .datasets import DATASET_VERSION, EVAL_CAPABILITIES
from .metrics import (
    accuracy,
    citation_validity_metrics,
    compute_latency_summary,
    field_level_accuracy,
    mean_reciprocal_rank,
    precision_at_k,
    recall_at_k,
)

__all__ = [
    "DATASET_VERSION",
    "EVAL_CAPABILITIES",
    "accuracy",
    "citation_validity_metrics",
    "compute_latency_summary",
    "field_level_accuracy",
    "mean_reciprocal_rank",
    "precision_at_k",
    "recall_at_k",
]
