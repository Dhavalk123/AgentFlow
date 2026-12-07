from google.genai import errors as genai_errors
import pytest
from app.ai_core.chunking_service import TextChunk
from app.ai_core.embedding_service import EmbeddingProviderInput
from app.ai_core.errors import (
    ChunkingServiceError,
    LLMServiceError,
    RetrievalServiceError,
)
from app.ai_core.retrieval_service import (
    EmbeddedChunk,
    MAX_RETRIEVAL_CHUNKS,
    embed_document_chunks,
    retrieve_relevant_chunks,
    search_embedded_chunks,
)


@pytest.mark.anyio
async def test_retrieve_relevant_chunks_preserves_metadata() -> None:
    source_text = (
        "Topic A: PostgreSQL indexes speed up SQL queries. "
        "Topic B: Photosynthesis converts sunlight into energy. "
        "Topic C: AgentFlow runs modular AI workflows."
    )

    async def mock_embed_batch(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        vectors: list[list[float]] = []
        for value in provider_input.values:
            if provider_input.task_type == "RETRIEVAL_QUERY" or "Photosynthesis" in value:
                vectors.append([0.95, 0.05, 0.0])
            elif "AgentFlow" in value:
                vectors.append([0.4, 0.6, 0.0])
            else:
                vectors.append([0.0, 0.1, 0.99])
        return vectors

    result = await retrieve_relevant_chunks(
        {
            "text": source_text,
            "query": "How does photosynthesis work?",
            "chunkSize": 55,
            "overlap": 0,
            "topK": 2,
        },
        embed_batch_fn=mock_embed_batch,
    )

    assert result["query"] == "How does photosynthesis work?"
    assert result["dimensions"] == 3
    assert result["totalChunks"] == 3
    assert len(result["results"]) == 2

    top = result["results"][0]
    assert "Photosynthesis" in top["text"]
    assert top["characterCount"] == top["endIndex"] - top["startIndex"]
    assert top["text"] == source_text[top["startIndex"] : top["endIndex"]]
    assert top["score"] > result["results"][1]["score"]


@pytest.mark.anyio
async def test_embed_document_chunks_and_search_embedded_chunks() -> None:
    chunks = [
        TextChunk(id=1, text="Alpha", start_index=0, end_index=5, character_count=5),
        TextChunk(id=2, text="Beta", start_index=5, end_index=9, character_count=4),
    ]

    async def mock_embed(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        return [[1.0, 0.0] if v == "Alpha" else [0.0, 1.0] for v in provider_input.values]

    embedded = await embed_document_chunks(chunks, embed_batch_fn=mock_embed)
    matches = search_embedded_chunks(
        [1.0, 0.0],
        embedded.embedded_chunks,
        top_k=5,
        min_score=0.8,
        query_model=embedded.model,
        document_model=embedded.model,
        expected_dimensions=embedded.dimensions,
    )

    assert len(matches) == 1
    assert matches[0]["id"] == 1
    assert matches[0]["text"] == "Alpha"
    assert matches[0]["score"] == 1.0


def test_rejects_incompatible_models_or_dimensions() -> None:
    chunks = [
        EmbeddedChunk(
            chunk=TextChunk(id=1, text="Hello", start_index=0, end_index=5, character_count=5),
            embedding=[1.0, 0.0, 0.0],
        )
    ]

    with pytest.raises(RetrievalServiceError) as dim_exc:
        search_embedded_chunks([1.0, 0.0], chunks)
    assert dim_exc.value.code == "VECTOR_COMPATIBILITY_ERROR"
    assert dim_exc.value.status_code == 502

    with pytest.raises(RetrievalServiceError) as model_exc:
        search_embedded_chunks(
            [1.0, 0.0, 0.0], chunks, query_model="model-a", document_model="model-b"
        )
    assert model_exc.value.code == "VECTOR_COMPATIBILITY_ERROR"
    assert model_exc.value.status_code == 502


@pytest.mark.anyio
async def test_enforces_limits_and_invalid_inputs_before_api_calls() -> None:
    api_calls = 0

    async def mock_embed(_input: EmbeddingProviderInput) -> list[list[float]]:
        nonlocal api_calls
        api_calls += 1
        return [[1.0, 0.0]]

    with pytest.raises(RetrievalServiceError) as limit_exc:
        await retrieve_relevant_chunks(
            {
                "text": "a" * ((MAX_RETRIEVAL_CHUNKS + 5) * 10),
                "query": "find a",
                "chunkSize": 10,
                "overlap": 0,
            },
            embed_batch_fn=mock_embed,
        )
    assert limit_exc.value.code == "RETRIEVAL_LIMIT_EXCEEDED"

    with pytest.raises(RetrievalServiceError) as query_exc:
        await retrieve_relevant_chunks(
            {"text": "Valid source text", "query": "   "},
            embed_batch_fn=mock_embed,
        )
    assert query_exc.value.code == "INVALID_RETRIEVAL_INPUT"

    with pytest.raises(ChunkingServiceError) as chunk_exc:
        await retrieve_relevant_chunks(
            {"text": "Valid", "query": "q", "chunkSize": 20, "overlap": 20},
            embed_batch_fn=mock_embed,
        )
    assert chunk_exc.value.code == "INVALID_CHUNK_OPTIONS"

    with pytest.raises(RetrievalServiceError) as topk_exc:
        await retrieve_relevant_chunks(
            {"text": "Valid", "query": "q", "topK": 0},
            embed_batch_fn=mock_embed,
        )
    assert topk_exc.value.code == "INVALID_RETRIEVAL_INPUT"

    assert api_calls == 0


@pytest.mark.anyio
async def test_propagates_provider_errors() -> None:
    async def raise_429(_input: EmbeddingProviderInput) -> list[list[float]]:
        raise genai_errors.APIError(429, {"error": {"message": "Quota exceeded"}})

    with pytest.raises(LLMServiceError) as exc_info:
        await retrieve_relevant_chunks(
            {"text": "Valid text for retrieval.", "query": "Valid query"},
            embed_batch_fn=raise_429,
        )
    assert exc_info.value.code == "RATE_LIMIT"
    assert exc_info.value.status_code == 429

