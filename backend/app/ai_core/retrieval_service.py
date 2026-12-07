from dataclasses import dataclass
import math
from typing import Any, Sequence
from .chunking_service import TextChunk, chunk_text
from .embedding_service import (
    EmbedBatchFn,
    MAX_EMBEDDING_TEXT_LENGTH,
    generate_embedding,
    generate_embeddings,
)
from .errors import RetrievalServiceError
from .vector_service import SimilarityCandidate, rank_by_similarity

MAX_RETRIEVAL_CHUNKS = 50
DEFAULT_TOP_K = 5

_ALLOWED_RETRIEVAL_KEYS = frozenset(
    {"text", "query", "chunkSize", "overlap", "topK", "minScore"}
)


@dataclass(frozen=True)
class EmbeddedChunk:
    chunk: TextChunk
    embedding: list[float]


@dataclass(frozen=True)
class EmbedDocumentChunksResult:
    embedded_chunks: list[EmbeddedChunk]
    model: str
    dimensions: int


def _validate_retrieval_params(raw_params: Any) -> dict[str, Any]:
    if not isinstance(raw_params, dict):
        raise RetrievalServiceError(
            "Retrieval parameters must be a JSON object.",
            400,
            "INVALID_RETRIEVAL_INPUT",
        )

    unknown_keys = [key for key in raw_params if key not in _ALLOWED_RETRIEVAL_KEYS]
    if unknown_keys:
        raise RetrievalServiceError(
            f'Unsupported parameter(s): {", ".join(unknown_keys)}.',
            400,
            "INVALID_RETRIEVAL_INPUT",
        )

    raw_query = raw_params.get("query")
    if not isinstance(raw_query, str) or not raw_query.strip():
        raise RetrievalServiceError(
            'Parameter "query" must be a non-empty string.',
            400,
            "INVALID_RETRIEVAL_INPUT",
        )

    trimmed_query = raw_query.strip()
    if len(trimmed_query) > MAX_EMBEDDING_TEXT_LENGTH:
        raise RetrievalServiceError(
            f'Parameter "query" exceeds maximum length of {MAX_EMBEDDING_TEXT_LENGTH} characters.',
            400,
            "INVALID_RETRIEVAL_INPUT",
        )

    raw_top_k = raw_params.get("topK")
    top_k = DEFAULT_TOP_K if raw_top_k is None else raw_top_k
    if (
        not isinstance(top_k, int)
        or isinstance(top_k, bool)
        or top_k <= 0
        or top_k > MAX_RETRIEVAL_CHUNKS
    ):
        raise RetrievalServiceError(
            f'Parameter "topK" must be an integer between 1 and {MAX_RETRIEVAL_CHUNKS}.',
            400,
            "INVALID_RETRIEVAL_INPUT",
        )

    min_score = raw_params.get("minScore")
    if min_score is not None:
        if (
            not isinstance(min_score, (int, float))
            or isinstance(min_score, bool)
            or not math.isfinite(min_score)
            or min_score < -1.0
            or min_score > 1.0
        ):
            raise RetrievalServiceError(
                'Parameter "minScore" must be a finite number between -1 and 1.',
                400,
                "INVALID_RETRIEVAL_INPUT",
            )

    return {
        "text": raw_params.get("text"),
        "query": trimmed_query,
        "chunk_size": raw_params.get("chunkSize"),
        "overlap": raw_params.get("overlap"),
        "top_k": top_k,
        "min_score": float(min_score) if min_score is not None else None,
    }


async def embed_document_chunks(
    chunks: Sequence[TextChunk],
    embed_batch_fn: EmbedBatchFn | None = None,
) -> EmbedDocumentChunksResult:
    """Generates document-purpose embeddings for an array of TextChunk objects."""
    if not isinstance(chunks, (list, tuple)) or len(chunks) == 0:
        raise RetrievalServiceError(
            'Parameter "chunks" must be a non-empty list of text chunks.',
            400,
            "INVALID_RETRIEVAL_INPUT",
        )

    if len(chunks) > MAX_RETRIEVAL_CHUNKS:
        raise RetrievalServiceError(
            f"Chunk count ({len(chunks)}) exceeds the per-request limit of {MAX_RETRIEVAL_CHUNKS} chunks.",
            400,
            "RETRIEVAL_LIMIT_EXCEEDED",
        )

    batch = await generate_embeddings(
        [chunk.text for chunk in chunks],
        purpose="document",
        embed_batch_fn=embed_batch_fn,
    )

    return EmbedDocumentChunksResult(
        embedded_chunks=[
            EmbeddedChunk(chunk=chunk, embedding=embedding)
            for chunk, embedding in zip(chunks, batch.embeddings)
        ],
        model=batch.model,
        dimensions=batch.dimensions,
    )


def search_embedded_chunks(
    query_embedding: list[float],
    embedded_chunks: Sequence[EmbeddedChunk],
    top_k: int = DEFAULT_TOP_K,
    min_score: float | None = None,
    query_model: str | None = None,
    document_model: str | None = None,
    expected_dimensions: int | None = None,
) -> list[dict[str, Any]]:
    """Searches pre-embedded chunks against a query embedding vector."""
    if not isinstance(embedded_chunks, (list, tuple)) or len(embedded_chunks) == 0:
        raise RetrievalServiceError(
            'Parameter "embeddedChunks" must be a non-empty list.',
            400,
            "INVALID_RETRIEVAL_INPUT",
        )

    if query_model and document_model and query_model != document_model:
        raise RetrievalServiceError(
            f'Incompatible embedding models: query uses "{query_model}" while chunks use "{document_model}".',
            502,
            "VECTOR_COMPATIBILITY_ERROR",
        )

    dims = (
        expected_dimensions
        if expected_dimensions is not None
        else len(embedded_chunks[0].embedding)
    )
    if len(query_embedding) != dims:
        raise RetrievalServiceError(
            f"Incompatible vector dimensions: query has {len(query_embedding)}, expected {dims}.",
            502,
            "VECTOR_COMPATIBILITY_ERROR",
        )

    for item in embedded_chunks:
        if len(item.embedding) != dims:
            raise RetrievalServiceError(
                f"Incompatible chunk vector dimensions: expected {dims}, got {len(item.embedding)}.",
                502,
                "VECTOR_COMPATIBILITY_ERROR",
            )

    ranked = rank_by_similarity(
        query_embedding,
        [
            SimilarityCandidate(vector=item.embedding, metadata=item.chunk)
            for item in embedded_chunks
        ],
        top_k=top_k,
        min_score=min_score,
    )

    return [
        {
            "id": item.metadata.id,
            "text": item.metadata.text,
            "startIndex": item.metadata.start_index,
            "endIndex": item.metadata.end_index,
            "characterCount": item.metadata.character_count,
            "score": round(item.score, 6),
        }
        for item in ranked
    ]


async def retrieve_relevant_chunks(
    params: dict[str, Any],
    embed_batch_fn: EmbedBatchFn | None = None,
) -> dict[str, Any]:
    """Chunks source text, embeds chunks and query, and returns top-ranked results."""
    validated = _validate_retrieval_params(params)

    chunks = chunk_text(
        validated["text"],
        chunk_size=validated["chunk_size"],
        overlap=validated["overlap"],
    )

    if len(chunks) > MAX_RETRIEVAL_CHUNKS:
        raise RetrievalServiceError(
            f'Source text produces {len(chunks)} chunks, exceeding the per-request limit of {MAX_RETRIEVAL_CHUNKS}. Increase "chunkSize" or shorten the input.',
            400,
            "RETRIEVAL_LIMIT_EXCEEDED",
        )

    doc_result = await embed_document_chunks(chunks, embed_batch_fn=embed_batch_fn)
    query_result = await generate_embedding(
        validated["query"],
        purpose="query",
        embed_batch_fn=embed_batch_fn,
    )

    results = search_embedded_chunks(
        query_result.embedding,
        doc_result.embedded_chunks,
        top_k=validated["top_k"],
        min_score=validated["min_score"],
        query_model=query_result.model,
        document_model=doc_result.model,
        expected_dimensions=doc_result.dimensions,
    )

    return {
        "query": validated["query"],
        "model": doc_result.model,
        "dimensions": doc_result.dimensions,
        "totalChunks": len(chunks),
        "results": results,
    }

