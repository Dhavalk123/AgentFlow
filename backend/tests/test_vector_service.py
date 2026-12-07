import math
import pytest
from app.ai_core.errors import VectorServiceError
from app.ai_core.vector_service import (
    SimilarityCandidate,
    cosine_similarity,
    dot_product,
    rank_by_similarity,
    vector_magnitude,
)


def test_dot_product_magnitude_and_cosine_similarity() -> None:
    assert dot_product([1, 2, 3], [4, 5, 6]) == 32.0
    assert vector_magnitude([3, 4]) == 5.0

    assert cosine_similarity([1, 2, 3], [1, 2, 3]) == 1.0
    assert cosine_similarity([2, 0], [10, 0]) == 1.0
    assert cosine_similarity([1, 0, 0], [0, 1, 0]) == 0.0
    assert cosine_similarity([1, -2, 3], [-1, 2, -3]) == -1.0

    expected = 32.0 / (math.sqrt(14.0) * math.sqrt(77.0))
    assert abs(cosine_similarity([1, 2, 3], [4, 5, 6]) - expected) < 1e-12


def test_clamps_floating_point_drift() -> None:
    v = [0.1, 0.2, 0.3, 0.7, 0.11, 0.13]
    sim = cosine_similarity(v, v)
    assert 0.999999999999 <= sim <= 1.0
    assert cosine_similarity([1, 0], [0, -1]) == 0.0


def test_rejects_invalid_vectors() -> None:
    with pytest.raises(VectorServiceError) as empty_exc:
        cosine_similarity([], [])
    assert empty_exc.value.code == "INVALID_VECTOR"

    with pytest.raises(VectorServiceError) as dim_exc:
        cosine_similarity([1, 2], [1, 2, 3])
    assert dim_exc.value.code == "DIMENSION_MISMATCH"

    with pytest.raises(VectorServiceError) as zero_exc:
        cosine_similarity([0, 0, 0], [1, 2, 3])
    assert zero_exc.value.code == "INVALID_VECTOR"

    with pytest.raises(VectorServiceError) as nan_exc:
        cosine_similarity([1.0, math.nan], [1.0, 2.0])
    assert nan_exc.value.code == "INVALID_VECTOR"

    with pytest.raises(VectorServiceError) as inf_exc:
        dot_product([1.0, math.inf], [1.0, 2.0])
    assert inf_exc.value.code == "INVALID_VECTOR"


def test_rank_by_similarity_tie_breaking_topk_and_min_score() -> None:
    query = [1.0, 0.0]
    candidates = [
        SimilarityCandidate(vector=[0.0, 1.0], metadata="orthogonal"),
        SimilarityCandidate(vector=[1.0, 1.0], metadata="tie-first"),
        SimilarityCandidate(vector=[-1.0, 0.0], metadata="opposite"),
        SimilarityCandidate(vector=[2.0, 2.0], metadata="tie-second"),
        SimilarityCandidate(vector=[3.0, 0.0], metadata="exact-match"),
    ]

    top3 = rank_by_similarity(query, candidates, top_k=3)
    assert len(top3) == 3
    assert top3[0].metadata == "exact-match"
    assert top3[0].score == 1.0
    assert top3[1].metadata == "tie-first"
    assert top3[2].metadata == "tie-second"

    filtered = rank_by_similarity(query, candidates, min_score=0.5)
    assert len(filtered) == 3
    assert all(item.score >= 0.5 for item in filtered)

