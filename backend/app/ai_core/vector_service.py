from dataclasses import dataclass
import math
from typing import Any, Generic, Sequence, TypeVar
from .errors import VectorServiceError

T = TypeVar("T")


@dataclass(frozen=True)
class SimilarityCandidate(Generic[T]):
    vector: list[float]
    metadata: T


@dataclass(frozen=True)
class RankedSimilarityResult(Generic[T]):
    score: float
    metadata: T


def _is_finite_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def _assert_valid_vector(vector: Any, label: str = "vector") -> Sequence[float]:
    if not isinstance(vector, (list, tuple)) or len(vector) == 0:
        raise VectorServiceError(
            f'Parameter "{label}" must be a non-empty numeric list.',
            400,
            "INVALID_VECTOR",
        )

    for index, value in enumerate(vector):
        if not _is_finite_number(value):
            raise VectorServiceError(
                f'Parameter "{label}" contains a non-finite value at index {index}.',
                400,
                "INVALID_VECTOR",
            )

    return vector


def _assert_equal_dimensions(a: Sequence[float], b: Sequence[float]) -> None:
    if len(a) != len(b):
        raise VectorServiceError(
            f"Vector dimension mismatch: {len(a)} != {len(b)}.",
            400,
            "DIMENSION_MISMATCH",
        )


def vector_magnitude(vector: Sequence[float]) -> float:
    """Computes Euclidean magnitude (L2 norm) of a numeric vector."""
    valid = _assert_valid_vector(vector, "vector")
    return math.sqrt(sum(v * v for v in valid))


def dot_product(a: Sequence[float], b: Sequence[float]) -> float:
    """Computes dot product of two equal-dimension numeric vectors."""
    valid_a = _assert_valid_vector(a, "a")
    valid_b = _assert_valid_vector(b, "b")
    _assert_equal_dimensions(valid_a, valid_b)
    return float(sum(x * y for x, y in zip(valid_a, valid_b)))


def cosine_similarity(a: Sequence[float], b: Sequence[float]) -> float:
    """Computes cosine similarity in [-1.0, 1.0], clamping floating-point drift."""
    valid_a = _assert_valid_vector(a, "a")
    valid_b = _assert_valid_vector(b, "b")
    _assert_equal_dimensions(valid_a, valid_b)

    dot = 0.0
    norm_sq_a = 0.0
    norm_sq_b = 0.0
    for va, vb in zip(valid_a, valid_b):
        dot += va * vb
        norm_sq_a += va * va
        norm_sq_b += vb * vb

    mag_a = math.sqrt(norm_sq_a)
    mag_b = math.sqrt(norm_sq_b)
    if mag_a == 0.0 or mag_b == 0.0:
        raise VectorServiceError(
            "Cannot compute cosine similarity for a zero-magnitude vector.",
            400,
            "INVALID_VECTOR",
        )

    raw = dot / (mag_a * mag_b)
    clamped = min(1.0, max(-1.0, raw))
    return 0.0 if clamped == 0.0 else clamped


def _validate_rank_options(
    top_k: int | None, min_score: float | None
) -> None:
    if top_k is not None:
        if not isinstance(top_k, int) or isinstance(top_k, bool) or top_k <= 0:
            raise VectorServiceError(
                'Parameter "topK" must be a positive integer.',
                400,
                "INVALID_RANK_OPTIONS",
            )

    if min_score is not None:
        if not _is_finite_number(min_score) or min_score < -1.0 or min_score > 1.0:
            raise VectorServiceError(
                'Parameter "minScore" must be a finite number between -1 and 1.',
                400,
                "INVALID_RANK_OPTIONS",
            )


def rank_by_similarity(
    query_vector: Sequence[float],
    candidates: Sequence[SimilarityCandidate[T]],
    top_k: int | None = None,
    min_score: float | None = None,
) -> list[RankedSimilarityResult[T]]:
    """Ranks candidates by descending cosine similarity with deterministic tie-breaking."""
    valid_query = _assert_valid_vector(query_vector, "queryVector")
    if vector_magnitude(valid_query) == 0.0:
        raise VectorServiceError(
            "Query vector cannot have zero magnitude.",
            400,
            "INVALID_VECTOR",
        )

    if not isinstance(candidates, (list, tuple)):
        raise VectorServiceError(
            'Parameter "candidates" must be a list.',
            400,
            "INVALID_VECTOR",
        )

    _validate_rank_options(top_k, min_score)

    scored: list[tuple[float, int, T]] = []
    for index, candidate in enumerate(candidates):
        score = cosine_similarity(valid_query, candidate.vector)
        if min_score is not None and score < min_score:
            continue
        scored.append((score, index, candidate.metadata))

    scored.sort(key=lambda item: (-item[0], item[1]))
    limited = scored[:top_k] if top_k is not None else scored

    return [
        RankedSimilarityResult(score=score, metadata=metadata)
        for score, _idx, metadata in limited
    ]

