"""Deterministic metric calculations for AgentFlow evaluations."""

import math
from statistics import median
from typing import Any, Sequence


def _safe_ratio(numerator: int | float, denominator: int) -> float | None:
    if denominator <= 0:
        return None
    return round(float(numerator) / float(denominator), 4)


def accuracy(passed: int, total: int) -> float | None:
    return _safe_ratio(passed, total)


def field_level_accuracy(
    expected: dict[str, Any], actual: dict[str, Any]
) -> tuple[float | None, dict[str, bool]]:
    """Computes per-field exact/typed match rate against expected extraction output."""
    if not expected:
        return None, {}

    per_field: dict[str, bool] = {}
    matched = 0
    for key, exp_val in expected.items():
        if key not in actual:
            per_field[key] = False
            continue
        act_val = actual[key]
        is_match = _values_match(exp_val, act_val)
        per_field[key] = is_match
        if is_match:
            matched += 1

    return _safe_ratio(matched, len(expected)), per_field


def _values_match(expected: Any, actual: Any) -> bool:
    if expected is None or actual is None:
        return expected is None and actual is None
    if isinstance(expected, bool) or isinstance(actual, bool):
        return isinstance(expected, bool) and isinstance(actual, bool) and expected == actual
    if isinstance(expected, (int, float)) and isinstance(actual, (int, float)):
        return math.isclose(float(expected), float(actual), rel_tol=1e-6, abs_tol=1e-6)
    if isinstance(expected, str) and isinstance(actual, str):
        return expected.strip().casefold() == actual.strip().casefold()
    if isinstance(expected, list) and isinstance(actual, list):
        return len(expected) == len(actual) and all(
            _values_match(e, a) for e, a in zip(expected, actual)
        )
    return expected == actual


def precision_at_k(
    retrieved_ids: Sequence[str], relevant_ids: set[str], k: int
) -> float:
    if k <= 0:
        return 0.0
    top = list(retrieved_ids)[:k]
    if not top:
        return 0.0
    hits = sum(1 for item in top if item in relevant_ids)
    return round(hits / len(top), 4)


def recall_at_k(
    retrieved_ids: Sequence[str], relevant_ids: set[str], k: int
) -> float:
    if not relevant_ids or k <= 0:
        return 0.0
    top = list(retrieved_ids)[:k]
    hits = sum(1 for item in top if item in relevant_ids)
    return round(hits / len(relevant_ids), 4)


def reciprocal_rank(retrieved_ids: Sequence[str], relevant_ids: set[str]) -> float:
    for idx, item in enumerate(retrieved_ids, start=1):
        if item in relevant_ids:
            return round(1.0 / idx, 4)
    return 0.0


def mean_reciprocal_rank(
    query_results: Sequence[tuple[Sequence[str], set[str]]]
) -> float | None:
    if not query_results:
        return None
    scores = [reciprocal_rank(retrieved, rel) for retrieved, rel in query_results]
    return round(sum(scores) / len(scores), 4)


def citation_validity_metrics(
    *,
    cited_ids: Sequence[int],
    valid_ids: set[int],
    expected_grounding: bool,
    actual_insufficient: bool,
) -> dict[str, Any]:
    """Evaluates citation grounding and fabricated citation prevention."""
    invalid_citations = [cid for cid in cited_ids if cid not in valid_ids]
    grounded_ok = (not actual_insufficient) if expected_grounding else actual_insufficient
    return {
        "validCitationCount": sum(1 for cid in cited_ids if cid in valid_ids),
        "invalidCitationCount": len(invalid_citations),
        "hallucinatedCitation": len(invalid_citations) > 0,
        "groundingStatusCorrect": grounded_ok,
    }


def compute_latency_summary(latencies_ms: Sequence[float]) -> dict[str, Any]:
    """Computes average, median, and P95 latencies; returns None fields when unmeasured."""
    cleaned = sorted(float(v) for v in latencies_ms if v is not None and math.isfinite(v) and v >= 0)
    if not cleaned:
        return {
            "sampleCount": 0,
            "avgMs": None,
            "medianMs": None,
            "p95Ms": None,
            "status": "unavailable",
        }
    p95_index = max(0, min(len(cleaned) - 1, math.ceil(0.95 * len(cleaned)) - 1))
    return {
        "sampleCount": len(cleaned),
        "avgMs": round(sum(cleaned) / len(cleaned), 2),
        "medianMs": round(float(median(cleaned)), 2),
        "p95Ms": round(cleaned[p95_index], 2),
        "status": "measured",
    }
