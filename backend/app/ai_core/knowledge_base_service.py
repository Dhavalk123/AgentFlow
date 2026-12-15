import asyncio
from datetime import datetime, timezone
import json
import math
from typing import Any, Sequence
import uuid
from psycopg_pool import AsyncConnectionPool
from ..config.env import get_settings
from ..db.pool import get_db_connection
from .document_service import DocumentInput, process_document
from .embedding_service import (
    EmbedBatchFn,
    MAX_EMBEDDING_BATCH_SIZE,
    MAX_EMBEDDING_TEXT_LENGTH,
    generate_embedding,
    generate_embeddings,
)
from .errors import KnowledgeBaseServiceError, LLMServiceError, RetrievalServiceError
from .llm_service import generate_ai_response
from .prompt_service import render_prompt
from .prompts.types import TONE_OPTIONS
from .rag_service import (
    LLMGeneratorFn,
    deduplicate_retrieved_chunks,
    select_context_within_budget,
    validate_source_references,
)
from .retrieval_service import DEFAULT_TOP_K, MAX_RETRIEVAL_CHUNKS

MAX_KB_NAME_LENGTH = 120
MAX_KB_DESCRIPTION_LENGTH = 1_000
MAX_INGEST_CHUNKS = 200
EMBEDDING_DIMENSIONS = 3072

_ALLOWED_SEARCH_KEYS = frozenset({"query", "topK", "minScore"})
_ALLOWED_ASK_KEYS = frozenset({"question", "topK", "minScore", "tone"})


def _is_strict_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _validate_uuid(raw_id: Any, label: str) -> str:
    if not isinstance(raw_id, str) or not raw_id.strip():
        raise KnowledgeBaseServiceError(
            f'Parameter "{label}" must be a valid UUID.',
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
        )
    try:
        return str(uuid.UUID(raw_id.strip()))
    except ValueError as exc:
        raise KnowledgeBaseServiceError(
            f'Parameter "{label}" must be a valid UUID.',
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
        ) from exc


def _to_iso(value: Any) -> str:
    if isinstance(value, datetime):
        utc_dt = value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return utc_dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return str(value)


def _format_vector_literal(embedding: Sequence[float]) -> str:
    if len(embedding) != EMBEDDING_DIMENSIONS:
        raise RetrievalServiceError(
            f"Incompatible embedding dimensions: expected {EMBEDDING_DIMENSIONS}, got {len(embedding)}.",
            502,
            "VECTOR_COMPATIBILITY_ERROR",
        )
    return "[" + ",".join(repr(float(val)) for val in embedding) + "]"


def _serialize_kb(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "name": row["name"],
        "description": row["description"],
        "documentCount": int(row.get("document_count", 0)),
        "chunkCount": int(row.get("chunk_count", 0)),
        "createdAt": _to_iso(row["created_at"]),
        "updatedAt": _to_iso(row["updated_at"]),
    }


def _serialize_document(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "knowledgeBaseId": str(row["knowledge_base_id"]),
        "filename": row["filename"],
        "fileType": row["file_type"],
        "fileSize": int(row["file_size"]),
        "pageCount": row["page_count"],
        "characterCount": int(row["character_count"]),
        "wordCount": int(row["word_count"]),
        "chunkCount": int(row["chunk_count"]),
        "metadata": row.get("metadata") or {},
        "createdAt": _to_iso(row["created_at"]),
    }


def _validate_kb_payload(name: Any, description: Any = "") -> tuple[str, str]:
    if not isinstance(name, str) or not name.strip():
        raise KnowledgeBaseServiceError(
            'Parameter "name" must be a non-empty string.',
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
        )
    trimmed_name = name.strip()
    if len(trimmed_name) > MAX_KB_NAME_LENGTH:
        raise KnowledgeBaseServiceError(
            f'Parameter "name" exceeds maximum length of {MAX_KB_NAME_LENGTH} characters.',
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
        )

    if description is None:
        trimmed_desc = ""
    elif isinstance(description, str):
        trimmed_desc = description.strip()
        if len(trimmed_desc) > MAX_KB_DESCRIPTION_LENGTH:
            raise KnowledgeBaseServiceError(
                f'Parameter "description" exceeds maximum length of {MAX_KB_DESCRIPTION_LENGTH} characters.',
                400,
                "INVALID_KNOWLEDGE_BASE_INPUT",
            )
    else:
        raise KnowledgeBaseServiceError(
            'Parameter "description" must be a string.',
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
        )

    return trimmed_name, trimmed_desc


def _validate_owner_user_id(user_id: Any) -> str:
    if not isinstance(user_id, str) or not user_id.strip():
        raise KnowledgeBaseServiceError(
            "Authenticated user ownership is required.",
            401,
            "AUTHENTICATION_REQUIRED",
        )
    return _validate_uuid(user_id, "userId")


async def _ensure_kb_exists(conn: Any, kb_uuid: str, *, user_id: str) -> None:
    owner_uuid = _validate_owner_user_id(user_id)
    row = await (
        await conn.execute(
            "SELECT id FROM knowledge_bases WHERE id = %s AND user_id = %s;",
            (kb_uuid, owner_uuid),
        )
    ).fetchone()
    if row is None:
        raise KnowledgeBaseServiceError(
            f'Knowledge base "{kb_uuid}" not found.',
            404,
            "KNOWLEDGE_BASE_NOT_FOUND",
        )


async def create_knowledge_base(
    name: str,
    description: str = "",
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Creates a new user-owned knowledge base record."""
    owner_uuid = _validate_owner_user_id(user_id)
    trimmed_name, trimmed_desc = _validate_kb_payload(name, description)

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            row = await (
                await conn.execute(
                    """
                    INSERT INTO knowledge_bases (user_id, name, description)
                    VALUES (%s, %s, %s)
                    RETURNING id, name, description, created_at, updated_at;
                    """,
                    (owner_uuid, trimmed_name, trimmed_desc),
                )
            ).fetchone()

    return _serialize_kb({**row, "document_count": 0, "chunk_count": 0})


async def list_knowledge_bases(
    *, user_id: str, db_pool: AsyncConnectionPool | None = None
) -> list[dict[str, Any]]:
    """Lists knowledge bases owned by the specified user with document and chunk counts."""
    owner_uuid = _validate_owner_user_id(user_id)
    async with get_db_connection(db_pool) as conn:
        rows = await (
            await conn.execute(
                """
                SELECT
                    kb.id,
                    kb.name,
                    kb.description,
                    kb.created_at,
                    kb.updated_at,
                    COALESCE(doc_counts.document_count, 0) AS document_count,
                    COALESCE(chunk_counts.chunk_count, 0) AS chunk_count
                FROM knowledge_bases kb
                LEFT JOIN (
                    SELECT d.knowledge_base_id, COUNT(*) AS document_count
                    FROM documents d
                    JOIN knowledge_bases owner_kb ON owner_kb.id = d.knowledge_base_id
                    WHERE owner_kb.user_id = %s
                    GROUP BY d.knowledge_base_id
                ) AS doc_counts ON doc_counts.knowledge_base_id = kb.id
                LEFT JOIN (
                    SELECT dc.knowledge_base_id, COUNT(*) AS chunk_count
                    FROM document_chunks dc
                    JOIN knowledge_bases owner_kb ON owner_kb.id = dc.knowledge_base_id
                    WHERE owner_kb.user_id = %s
                    GROUP BY dc.knowledge_base_id
                ) AS chunk_counts ON chunk_counts.knowledge_base_id = kb.id
                WHERE kb.user_id = %s
                ORDER BY kb.created_at DESC;
                """,
                (owner_uuid, owner_uuid, owner_uuid),
            )
        ).fetchall()

    return [_serialize_kb(row) for row in rows]


async def get_knowledge_base(
    kb_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Retrieves a single user-owned knowledge base by ID."""
    owner_uuid = _validate_owner_user_id(user_id)
    kb_uuid = _validate_uuid(kb_id, "id")

    async with get_db_connection(db_pool) as conn:
        row = await (
            await conn.execute(
                """
                SELECT
                    kb.id,
                    kb.name,
                    kb.description,
                    kb.created_at,
                    kb.updated_at,
                    (
                        SELECT COUNT(*)
                        FROM documents d
                        WHERE d.knowledge_base_id = kb.id
                    ) AS document_count,
                    (
                        SELECT COUNT(*)
                        FROM document_chunks dc
                        WHERE dc.knowledge_base_id = kb.id
                    ) AS chunk_count
                FROM knowledge_bases kb
                WHERE kb.id = %s AND kb.user_id = %s;
                """,
                (kb_uuid, owner_uuid),
            )
        ).fetchone()

    if row is None:
        raise KnowledgeBaseServiceError(
            f'Knowledge base "{kb_uuid}" not found.',
            404,
            "KNOWLEDGE_BASE_NOT_FOUND",
        )

    return _serialize_kb(row)


async def delete_knowledge_base(
    kb_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Deletes a user-owned knowledge base and cascades to its documents and chunks."""
    owner_uuid = _validate_owner_user_id(user_id)
    kb_uuid = _validate_uuid(kb_id, "id")

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            row = await (
                await conn.execute(
                    "DELETE FROM knowledge_bases WHERE id = %s AND user_id = %s RETURNING id;",
                    (kb_uuid, owner_uuid),
                )
            ).fetchone()

    if row is None:
        raise KnowledgeBaseServiceError(
            f'Knowledge base "{kb_uuid}" not found.',
            404,
            "KNOWLEDGE_BASE_NOT_FOUND",
        )

    return {"deleted": True, "id": str(row["id"])}


async def ingest_document_to_knowledge_base(
    kb_id: str,
    doc_input: DocumentInput,
    *,
    user_id: str,
    chunk_size: int | None = None,
    overlap: int | None = None,
    embed_batch_fn: EmbedBatchFn | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Processes, embeds, and atomically stores a document and its chunks in PostgreSQL."""
    owner_uuid = _validate_owner_user_id(user_id)
    kb_uuid = _validate_uuid(kb_id, "id")

    # Verify knowledge base ownership before processing or calling Gemini.
    async with get_db_connection(db_pool) as conn:
        await _ensure_kb_exists(conn, kb_uuid, user_id=owner_uuid)

    processed = await asyncio.to_thread(
        process_document,
        doc_input,
        chunk_size=chunk_size,
        overlap=overlap,
    )
    chunks: list[dict[str, Any]] = processed["chunks"]
    if len(chunks) > MAX_INGEST_CHUNKS:
        raise KnowledgeBaseServiceError(
            f'Document produces {len(chunks)} chunks, exceeding the ingestion limit of {MAX_INGEST_CHUNKS} chunks.',
            400,
            "KNOWLEDGE_BASE_LIMIT_EXCEEDED",
        )

    # Generate document embeddings in bounded batches before opening a DB transaction.
    all_embeddings: list[list[float]] = []
    embedding_model = get_settings().gemini_embedding_model
    dimensions = EMBEDDING_DIMENSIONS

    for start in range(0, len(chunks), MAX_EMBEDDING_BATCH_SIZE):
        batch_texts = [c["text"] for c in chunks[start : start + MAX_EMBEDDING_BATCH_SIZE]]
        batch_res = await generate_embeddings(
            batch_texts,
            purpose="document",
            embed_batch_fn=embed_batch_fn,
        )
        if batch_res.dimensions != EMBEDDING_DIMENSIONS:
            raise RetrievalServiceError(
                f"Incompatible embedding dimensions: expected {EMBEDDING_DIMENSIONS}, got {batch_res.dimensions}.",
                502,
                "VECTOR_COMPATIBILITY_ERROR",
            )
        embedding_model = batch_res.model
        dimensions = batch_res.dimensions
        all_embeddings.extend(batch_res.embeddings)

    doc_metadata = {"filename": processed["filename"], "fileType": processed["fileType"]}
    if processed["pageCount"] is not None:
        doc_metadata["pageCount"] = processed["pageCount"]

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            await _ensure_kb_exists(conn, kb_uuid, user_id=owner_uuid)
            doc_row = await (
                await conn.execute(
                    """
                    INSERT INTO documents (
                        knowledge_base_id,
                        filename,
                        file_type,
                        file_size,
                        page_count,
                        character_count,
                        word_count,
                        chunk_count,
                        metadata
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                    RETURNING
                        id,
                        knowledge_base_id,
                        filename,
                        file_type,
                        file_size,
                        page_count,
                        character_count,
                        word_count,
                        chunk_count,
                        metadata,
                        created_at;
                    """,
                    (
                        kb_uuid,
                        processed["filename"],
                        processed["fileType"],
                        processed["fileSize"],
                        processed["pageCount"],
                        processed["characterCount"],
                        processed["wordCount"],
                        processed["chunkCount"],
                        json.dumps(doc_metadata),
                    ),
                )
            ).fetchone()

            document_id = str(doc_row["id"])
            chunk_rows = [
                (
                    kb_uuid,
                    document_id,
                    idx,
                    chunk["text"],
                    chunk["startIndex"],
                    chunk["endIndex"],
                    chunk["characterCount"],
                    embedding_model,
                    _format_vector_literal(embedding),
                    json.dumps({**doc_metadata, "chunkIndex": idx}),
                )
                for idx, (chunk, embedding) in enumerate(zip(chunks, all_embeddings))
            ]
            if chunk_rows:
                async with conn.cursor() as cur:
                    await cur.executemany(
                        """
                        INSERT INTO document_chunks (
                            knowledge_base_id,
                            document_id,
                            chunk_index,
                            content,
                            start_index,
                            end_index,
                            character_count,
                            embedding_model,
                            embedding,
                            metadata
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::vector, %s::jsonb);
                        """,
                        chunk_rows,
                    )

            await conn.execute(
                "UPDATE knowledge_bases SET updated_at = NOW() WHERE id = %s;",
                (kb_uuid,),
            )

    return {
        **_serialize_document(doc_row),
        "embeddingModel": embedding_model,
        "dimensions": dimensions,
    }


async def list_knowledge_base_documents(
    kb_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> list[dict[str, Any]]:
    """Lists all documents stored in a user-owned knowledge base."""
    owner_uuid = _validate_owner_user_id(user_id)
    kb_uuid = _validate_uuid(kb_id, "id")

    async with get_db_connection(db_pool) as conn:
        await _ensure_kb_exists(conn, kb_uuid, user_id=owner_uuid)
        rows = await (
            await conn.execute(
                """
                SELECT
                    d.id,
                    d.knowledge_base_id,
                    d.filename,
                    d.file_type,
                    d.file_size,
                    d.page_count,
                    d.character_count,
                    d.word_count,
                    d.chunk_count,
                    d.metadata,
                    d.created_at
                FROM documents d
                JOIN knowledge_bases kb ON kb.id = d.knowledge_base_id
                WHERE d.knowledge_base_id = %s AND kb.user_id = %s
                ORDER BY d.created_at DESC;
                """,
                (kb_uuid, owner_uuid),
            )
        ).fetchall()

    return [_serialize_document(row) for row in rows]


async def delete_knowledge_base_document(
    kb_id: str,
    document_id: str,
    *,
    user_id: str,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Deletes a document (and its chunks via cascade) from a user-owned knowledge base."""
    owner_uuid = _validate_owner_user_id(user_id)
    kb_uuid = _validate_uuid(kb_id, "id")
    doc_uuid = _validate_uuid(document_id, "documentId")

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            await _ensure_kb_exists(conn, kb_uuid, user_id=owner_uuid)
            row = await (
                await conn.execute(
                    """
                    DELETE FROM documents d
                    USING knowledge_bases kb
                    WHERE d.id = %s
                      AND d.knowledge_base_id = %s
                      AND kb.id = d.knowledge_base_id
                      AND kb.user_id = %s
                    RETURNING d.id;
                    """,
                    (doc_uuid, kb_uuid, owner_uuid),
                )
            ).fetchone()
            if row is None:
                raise KnowledgeBaseServiceError(
                    f'Document "{doc_uuid}" not found in knowledge base "{kb_uuid}".',
                    404,
                    "DOCUMENT_NOT_FOUND",
                )
            await conn.execute(
                "UPDATE knowledge_bases SET updated_at = NOW() WHERE id = %s AND user_id = %s;",
                (kb_uuid, owner_uuid),
            )

    return {"deleted": True, "id": str(row["id"]), "knowledgeBaseId": kb_uuid}


def _validate_search_options(
    raw_params: Any,
    *,
    allowed_keys: frozenset[str],
    text_field: str,
) -> dict[str, Any]:
    if not isinstance(raw_params, dict):
        raise KnowledgeBaseServiceError(
            "Request body must be a JSON object.",
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
        )

    unknown = [k for k in raw_params if k not in allowed_keys]
    if unknown:
        raise KnowledgeBaseServiceError(
            f'Unsupported parameter(s): {", ".join(unknown)}.',
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
        )

    raw_text = raw_params.get(text_field)
    if not isinstance(raw_text, str) or not raw_text.strip():
        raise KnowledgeBaseServiceError(
            f'Parameter "{text_field}" must be a non-empty string.',
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
        )
    trimmed_text = raw_text.strip()
    if len(trimmed_text) > MAX_EMBEDDING_TEXT_LENGTH:
        raise KnowledgeBaseServiceError(
            f'Parameter "{text_field}" exceeds maximum length of {MAX_EMBEDDING_TEXT_LENGTH} characters.',
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
        )

    raw_top_k = raw_params.get("topK")
    top_k = DEFAULT_TOP_K if raw_top_k is None else raw_top_k
    if not _is_strict_int(top_k) or top_k <= 0 or top_k > MAX_RETRIEVAL_CHUNKS:
        raise KnowledgeBaseServiceError(
            f'Parameter "topK" must be an integer between 1 and {MAX_RETRIEVAL_CHUNKS}.',
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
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
            raise KnowledgeBaseServiceError(
                'Parameter "minScore" must be a finite number between -1 and 1.',
                400,
                "INVALID_KNOWLEDGE_BASE_INPUT",
            )

    tone = raw_params.get("tone")
    if tone is not None and (not isinstance(tone, str) or tone not in TONE_OPTIONS):
        raise KnowledgeBaseServiceError(
            f'Invalid value for "tone". Allowed values: {", ".join(TONE_OPTIONS)}.',
            400,
            "INVALID_KNOWLEDGE_BASE_INPUT",
        )

    return {
        text_field: trimmed_text,
        "top_k": top_k,
        "min_score": float(min_score) if min_score is not None else None,
        "tone": tone,
    }


async def search_knowledge_base(
    kb_id: str,
    params: dict[str, Any],
    *,
    user_id: str,
    embed_batch_fn: EmbedBatchFn | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Embeds the query and searches stored chunks in PostgreSQL scoped to owner user_id."""
    owner_uuid = _validate_owner_user_id(user_id)
    kb_uuid = _validate_uuid(kb_id, "id")
    validated = _validate_search_options(
        params, allowed_keys=_ALLOWED_SEARCH_KEYS, text_field="query"
    )
    current_model = get_settings().gemini_embedding_model

    async with get_db_connection(db_pool) as conn:
        await _ensure_kb_exists(conn, kb_uuid, user_id=owner_uuid)
        model_rows = await (
            await conn.execute(
                """
                SELECT DISTINCT dc.embedding_model
                FROM document_chunks dc
                JOIN knowledge_bases kb ON kb.id = dc.knowledge_base_id
                WHERE dc.knowledge_base_id = %s AND kb.user_id = %s;
                """,
                (kb_uuid, owner_uuid),
            )
        ).fetchall()

    stored_models = {row["embedding_model"] for row in model_rows}
    if not stored_models:
        return {
            "knowledgeBaseId": kb_uuid,
            "query": validated["query"],
            "model": current_model,
            "dimensions": EMBEDDING_DIMENSIONS,
            "totalResults": 0,
            "results": [],
        }

    if current_model not in stored_models:
        raise RetrievalServiceError(
            f'Knowledge base chunks use incompatible embedding model(s) ({", ".join(sorted(stored_models))}) for configured model "{current_model}".',
            502,
            "VECTOR_COMPATIBILITY_ERROR",
        )

    query_result = await generate_embedding(
        validated["query"],
        purpose="query",
        embed_batch_fn=embed_batch_fn,
    )
    vector_literal = _format_vector_literal(query_result.embedding)

    async with get_db_connection(db_pool) as conn:
        if validated["min_score"] is not None:
            rows = await (
                await conn.execute(
                    """
                    SELECT
                        dc.id AS chunk_id,
                        dc.document_id,
                        d.filename,
                        dc.chunk_index,
                        dc.content,
                        dc.start_index,
                        dc.end_index,
                        dc.character_count,
                        dc.metadata,
                        1 - (dc.embedding <=> %s::vector) AS similarity
                    FROM document_chunks dc
                    JOIN documents d ON d.id = dc.document_id
                    JOIN knowledge_bases kb ON kb.id = dc.knowledge_base_id
                    WHERE dc.knowledge_base_id = %s
                      AND kb.user_id = %s
                      AND dc.embedding_model = %s
                      AND (1 - (dc.embedding <=> %s::vector)) >= %s
                    ORDER BY dc.embedding <=> %s::vector ASC, dc.created_at ASC, dc.chunk_index ASC
                    LIMIT %s;
                    """,
                    (
                        vector_literal,
                        kb_uuid,
                        owner_uuid,
                        query_result.model,
                        vector_literal,
                        validated["min_score"],
                        vector_literal,
                        validated["top_k"],
                    ),
                )
            ).fetchall()
        else:
            rows = await (
                await conn.execute(
                    """
                    SELECT
                        dc.id AS chunk_id,
                        dc.document_id,
                        d.filename,
                        dc.chunk_index,
                        dc.content,
                        dc.start_index,
                        dc.end_index,
                        dc.character_count,
                        dc.metadata,
                        1 - (dc.embedding <=> %s::vector) AS similarity
                    FROM document_chunks dc
                    JOIN documents d ON d.id = dc.document_id
                    JOIN knowledge_bases kb ON kb.id = dc.knowledge_base_id
                    WHERE dc.knowledge_base_id = %s
                      AND kb.user_id = %s
                      AND dc.embedding_model = %s
                    ORDER BY dc.embedding <=> %s::vector ASC, dc.created_at ASC, dc.chunk_index ASC
                    LIMIT %s;
                    """,
                    (
                        vector_literal,
                        kb_uuid,
                        owner_uuid,
                        query_result.model,
                        vector_literal,
                        validated["top_k"],
                    ),
                )
            ).fetchall()

    results: list[dict[str, Any]] = []
    for row in rows:
        raw_score = float(row["similarity"])
        clamped_score = round(min(1.0, max(-1.0, raw_score)), 6)
        results.append(
            {
                "chunkId": str(row["chunk_id"]),
                "documentId": str(row["document_id"]),
                "filename": row["filename"],
                "chunkIndex": int(row["chunk_index"]),
                "text": row["content"],
                "startIndex": int(row["start_index"]),
                "endIndex": int(row["end_index"]),
                "characterCount": int(row["character_count"]),
                "score": clamped_score,
                "metadata": row.get("metadata") or {},
            }
        )

    return {
        "knowledgeBaseId": kb_uuid,
        "query": validated["query"],
        "model": query_result.model,
        "dimensions": query_result.dimensions,
        "totalResults": len(results),
        "results": results,
    }


async def ask_knowledge_base(
    kb_id: str,
    params: dict[str, Any],
    *,
    user_id: str,
    generate_fn: LLMGeneratorFn | None = None,
    embed_batch_fn: EmbedBatchFn | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Answers a question grounded in a user-owned knowledge base using stored embeddings and RAG."""
    owner_uuid = _validate_owner_user_id(user_id)
    kb_uuid = _validate_uuid(kb_id, "id")
    validated = _validate_search_options(
        params, allowed_keys=_ALLOWED_ASK_KEYS, text_field="question"
    )

    candidate_limit = min(max(validated["top_k"] * 2, validated["top_k"]), MAX_RETRIEVAL_CHUNKS)
    search_params: dict[str, Any] = {
        "query": validated["question"],
        "topK": candidate_limit,
    }
    if validated["min_score"] is not None:
        search_params["minScore"] = validated["min_score"]

    search_result = await search_knowledge_base(
        kb_uuid,
        search_params,
        user_id=owner_uuid,
        embed_batch_fn=embed_batch_fn,
        db_pool=db_pool,
    )

    raw_results = search_result["results"]
    if validated["min_score"] is None:
        relevant_results = [item for item in raw_results if item["score"] > 0.0]
    else:
        relevant_results = raw_results

    retrieved_count = len(relevant_results)
    if retrieved_count == 0:
        return {
            "knowledgeBaseId": kb_uuid,
            "answer": "Insufficient context: no relevant document chunks were found in this knowledge base to answer this question.",
            "sources": [],
            "sourceReferences": [],
            "retrievedChunks": 0,
            "usedChunks": 0,
            "contextCharacterCount": 0,
            "model": None,
            "insufficientContext": True,
        }

    # Assign sequential citation numbers [Source 1], [Source 2], ... for RAG prompt/validation.
    numbered_candidates: list[dict[str, Any]] = []
    for index, item in enumerate(relevant_results, start=1):
        numbered_candidates.append(
            {
                **item,
                "id": index,
            }
        )

    deduplicated = deduplicate_retrieved_chunks(numbered_candidates)[: validated["top_k"]]
    used_chunks, context_str = select_context_within_budget(
        validated["question"],
        deduplicated,
        validated["tone"],
    )

    render_params: dict[str, Any] = {
        "question": validated["question"],
        "context": context_str,
    }
    if validated["tone"] is not None:
        render_params["tone"] = validated["tone"]

    rendered = render_prompt("rag", render_params)
    generator = generate_fn or generate_ai_response
    llm_response = await generator(rendered.prompt, rendered.system_instruction)

    answer_text = llm_response.text.strip()
    if not answer_text:
        raise LLMServiceError(
            "AI provider returned an empty response.",
            502,
            "PROVIDER_ERROR",
        )

    valid_ids = {item["id"] for item in used_chunks}
    cited_ids = validate_source_references(answer_text, valid_ids)
    cited_set = set(cited_ids)

    sources = [
        {
            "id": item["id"],
            "reference": f'[Source {item["id"]}]',
            "chunkId": item["chunkId"],
            "documentId": item["documentId"],
            "filename": item["filename"],
            "chunkIndex": item["chunkIndex"],
            "text": item["text"],
            "score": item["score"],
            "cited": item["id"] in cited_set,
            "startIndex": item["startIndex"],
            "endIndex": item["endIndex"],
            "characterCount": item["characterCount"],
            "metadata": item["metadata"],
        }
        for item in used_chunks
    ]

    return {
        "knowledgeBaseId": kb_uuid,
        "answer": answer_text,
        "sources": sources,
        "sourceReferences": [f"[Source {src_id}]" for src_id in cited_ids],
        "retrievedChunks": retrieved_count,
        "usedChunks": len(used_chunks),
        "contextCharacterCount": len(context_str),
        "model": llm_response.model,
        "insufficientContext": False,
    }
