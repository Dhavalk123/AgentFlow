from contextlib import asynccontextmanager
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import math
import os
import sqlite3
import time
from typing import Any
import uuid
import psycopg
from psycopg_pool import PoolTimeout
import pytest
from app.ai_core.document_service import DocumentInput
from app.ai_core.embedding_service import EmbeddingProviderInput
from app.ai_core.errors import (
    DatabaseServiceError,
    KnowledgeBaseServiceError,
    LLMServiceError,
    RagServiceError,
    RetrievalServiceError,
)
from app.ai_core.knowledge_base_service import (
    EMBEDDING_DIMENSIONS,
    ask_knowledge_base,
    create_knowledge_base,
    delete_knowledge_base,
    delete_knowledge_base_document,
    get_knowledge_base,
    ingest_document_to_knowledge_base,
    list_knowledge_base_documents,
    list_knowledge_bases,
    search_knowledge_base,
)
from app.ai_core.llm_service import LLMResponse
from app.config.env import get_settings
from app.db.pool import get_db_connection, map_database_error, require_database_url
from tests.test_document_service import _build_synthetic_pdf


def _unit_vector(dim0: float, dim1: float, dim2: float = 0.0) -> list[float]:
    vec = [0.0] * EMBEDDING_DIMENSIONS
    norm = math.sqrt(dim0 * dim0 + dim1 * dim1 + dim2 * dim2) or 1.0
    vec[0] = dim0 / norm
    vec[1] = dim1 / norm
    vec[2] = dim2 / norm
    return vec


def _parse_vector(literal: str) -> list[float]:
    return json.loads(literal)


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(x * x for x in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


class _FakeResult:
    def __init__(self, rows: list[dict[str, Any]] | None = None) -> None:
        self._rows = rows or []

    async def fetchone(self) -> dict[str, Any] | None:
        return self._rows[0] if self._rows else None

    async def fetchall(self) -> list[dict[str, Any]]:
        return list(self._rows)


class _FakeCursor:
    def __init__(self, pool: "FakePostgresPool") -> None:
        self._pool = pool

    async def executemany(
        self, sql: str, params_seq: list[tuple[Any, ...]]
    ) -> None:
        self._pool._executemany(sql, list(params_seq))


class _FakeConnection:
    def __init__(self, pool: "FakePostgresPool") -> None:
        self._pool = pool

    @asynccontextmanager
    async def transaction(self):
        snapshot = (
            deepcopy(self._pool.knowledge_bases),
            deepcopy(self._pool.documents),
            deepcopy(self._pool.document_chunks),
        )
        try:
            yield
        except Exception:
            (
                self._pool.knowledge_bases,
                self._pool.documents,
                self._pool.document_chunks,
            ) = snapshot
            raise

    @asynccontextmanager
    async def cursor(self):
        yield _FakeCursor(self._pool)

    async def execute(self, sql: str, params: tuple[Any, ...] | None = None) -> _FakeResult:
        return self._pool._execute(sql, params or ())


class FakePostgresPool:
    """In-memory transactional PostgreSQL + pgvector simulator for offline tests."""

    def __init__(self) -> None:
        self.knowledge_bases: dict[str, dict[str, Any]] = {}
        self.documents: dict[str, dict[str, Any]] = {}
        self.document_chunks: list[dict[str, Any]] = []
        self.executed_queries: list[tuple[str, tuple[Any, ...]]] = []
        self.executemany_calls: list[tuple[str, list[tuple[Any, ...]]]] = []
        self.fail_on_chunk_insert: Exception | None = None
        self.fail_on_connect: Exception | None = None
        self._clock = datetime(2026, 1, 1, tzinfo=timezone.utc)

    def _next_now(self) -> datetime:
        self._clock += timedelta(seconds=1)
        return self._clock

    @asynccontextmanager
    async def connection(self):
        if self.fail_on_connect is not None:
            raise self.fail_on_connect
        yield _FakeConnection(self)

    def _executemany(self, sql: str, params_seq: list[tuple[Any, ...]]) -> None:
        normalized = " ".join(sql.split())
        self.executemany_calls.append((normalized, params_seq))
        for params in params_seq:
            self._execute(sql, params)

    def _execute(self, sql: str, params: tuple[Any, ...]) -> _FakeResult:
        normalized = " ".join(sql.split())
        self.executed_queries.append((normalized, params))

        if normalized.startswith("INSERT INTO knowledge_bases"):
            now = self._next_now()
            kb_id = str(uuid.uuid4())
            record = {
                "id": kb_id,
                "user_id": params[0],
                "name": params[1],
                "description": params[2],
                "created_at": now,
                "updated_at": now,
            }
            self.knowledge_bases[kb_id] = record
            return _FakeResult([dict(record)])

        if "FROM knowledge_bases kb" in normalized and "WHERE kb.id = %s AND kb.user_id = %s" in normalized:
            kb_id, owner_id = params[0], params[1]
            kb = self.knowledge_bases.get(kb_id)
            if kb is None or kb.get("user_id") != owner_id:
                return _FakeResult([])
            return _FakeResult([self._with_counts(kb)])

        if "FROM knowledge_bases kb" in normalized:
            owner_id = params[2]
            items = [
                self._with_counts(kb)
                for kb in sorted(
                    self.knowledge_bases.values(),
                    key=lambda row: row["created_at"],
                    reverse=True,
                )
                if kb.get("user_id") == owner_id
            ]
            return _FakeResult(items)

        if normalized == "SELECT id FROM knowledge_bases WHERE id = %s AND user_id = %s;":
            kb_id, owner_id = params[0], params[1]
            kb = self.knowledge_bases.get(kb_id)
            if kb is None or kb.get("user_id") != owner_id:
                return _FakeResult([])
            return _FakeResult([{"id": kb_id}])

        if normalized.startswith("DELETE FROM knowledge_bases WHERE id = %s AND user_id = %s"):
            kb_id, owner_id = params[0], params[1]
            kb = self.knowledge_bases.get(kb_id)
            if kb is None or kb.get("user_id") != owner_id:
                return _FakeResult([])
            del self.knowledge_bases[kb_id]
            self.documents = {
                doc_id: doc
                for doc_id, doc in self.documents.items()
                if doc["knowledge_base_id"] != kb_id
            }
            self.document_chunks = [
                ch for ch in self.document_chunks if ch["knowledge_base_id"] != kb_id
            ]
            return _FakeResult([{"id": kb_id}])

        if normalized.startswith("INSERT INTO documents"):
            now = self._next_now()
            doc_id = str(uuid.uuid4())
            record = {
                "id": doc_id,
                "knowledge_base_id": params[0],
                "filename": params[1],
                "file_type": params[2],
                "file_size": params[3],
                "page_count": params[4],
                "character_count": params[5],
                "word_count": params[6],
                "chunk_count": params[7],
                "metadata": json.loads(params[8]),
                "created_at": now,
            }
            self.documents[doc_id] = record
            return _FakeResult([dict(record)])

        if normalized.startswith("INSERT INTO document_chunks"):
            if self.fail_on_chunk_insert is not None:
                raise self.fail_on_chunk_insert
            now = self._next_now()
            chunk_id = str(uuid.uuid4())
            record = {
                "id": chunk_id,
                "knowledge_base_id": params[0],
                "document_id": params[1],
                "chunk_index": params[2],
                "content": params[3],
                "start_index": params[4],
                "end_index": params[5],
                "character_count": params[6],
                "embedding_model": params[7],
                "embedding": _parse_vector(params[8]),
                "metadata": json.loads(params[9]),
                "created_at": now,
            }
            self.document_chunks.append(record)
            return _FakeResult([])

        if normalized.startswith("UPDATE knowledge_bases SET updated_at = NOW()"):
            kb_id = params[0]
            if kb_id in self.knowledge_bases:
                self.knowledge_bases[kb_id]["updated_at"] = self._next_now()
            return _FakeResult([])

        if "FROM documents d JOIN knowledge_bases kb" in normalized and "WHERE d.knowledge_base_id = %s AND kb.user_id = %s" in normalized:
            kb_id, owner_id = params[0], params[1]
            kb = self.knowledge_bases.get(kb_id)
            if kb is None or kb.get("user_id") != owner_id:
                return _FakeResult([])
            docs = [
                dict(doc)
                for doc in sorted(
                    self.documents.values(),
                    key=lambda row: row["created_at"],
                    reverse=True,
                )
                if doc["knowledge_base_id"] == kb_id
            ]
            return _FakeResult(docs)

        if normalized.startswith("DELETE FROM documents d USING knowledge_bases kb"):
            doc_id, kb_id, owner_id = params[0], params[1], params[2]
            kb = self.knowledge_bases.get(kb_id)
            doc = self.documents.get(doc_id)
            if kb is None or kb.get("user_id") != owner_id or doc is None or doc["knowledge_base_id"] != kb_id:
                return _FakeResult([])
            del self.documents[doc_id]
            self.document_chunks = [
                ch for ch in self.document_chunks if ch["document_id"] != doc_id
            ]
            return _FakeResult([{"id": doc_id}])

        if normalized.startswith("SELECT DISTINCT dc.embedding_model FROM document_chunks"):
            kb_id, owner_id = params[0], params[1]
            kb = self.knowledge_bases.get(kb_id)
            if kb is None or kb.get("user_id") != owner_id:
                return _FakeResult([])
            models = sorted(
                {
                    ch["embedding_model"]
                    for ch in self.document_chunks
                    if ch["knowledge_base_id"] == kb_id
                }
            )
            return _FakeResult([{"embedding_model": model} for model in models])

        if "1 - (dc.embedding <=> %s::vector) AS similarity" in normalized:
            query_vec = _parse_vector(params[0])
            kb_id = params[1]
            owner_id = params[2]
            model = params[3]
            has_min_score = "AND (1 - (dc.embedding <=> %s::vector)) >= %s" in normalized
            min_score = float(params[5]) if has_min_score else None
            limit = int(params[7] if has_min_score else params[5])

            kb = self.knowledge_bases.get(kb_id)
            if kb is None or kb.get("user_id") != owner_id:
                return _FakeResult([])

            scored: list[tuple[float, dict[str, Any]]] = []
            for ch in self.document_chunks:
                if ch["knowledge_base_id"] != kb_id or ch["embedding_model"] != model:
                    continue
                sim = _cosine_similarity(query_vec, ch["embedding"])
                if min_score is not None and sim < min_score:
                    continue
                doc = self.documents[ch["document_id"]]
                scored.append(
                    (
                        sim,
                        {
                            "chunk_id": ch["id"],
                            "document_id": ch["document_id"],
                            "filename": doc["filename"],
                            "chunk_index": ch["chunk_index"],
                            "content": ch["content"],
                            "start_index": ch["start_index"],
                            "end_index": ch["end_index"],
                            "character_count": ch["character_count"],
                            "metadata": ch["metadata"],
                            "similarity": sim,
                            "_created_at": ch["created_at"],
                        },
                    )
                )

            scored.sort(
                key=lambda item: (-item[0], item[1]["_created_at"], item[1]["chunk_index"])
            )
            return _FakeResult([item[1] for item in scored[:limit]])

        raise AssertionError(f"Unexpected SQL in FakePostgresPool: {normalized}")

    def _with_counts(self, kb: dict[str, Any]) -> dict[str, Any]:
        kb_id = kb["id"]
        doc_count = sum(
            1 for doc in self.documents.values() if doc["knowledge_base_id"] == kb_id
        )
        chunk_count = sum(
            1 for ch in self.document_chunks if ch["knowledge_base_id"] == kb_id
        )
        return {**kb, "document_count": doc_count, "chunk_count": chunk_count}


def test_missing_database_url_raises_safe_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "")
    with pytest.raises(DatabaseServiceError) as exc_info:
        require_database_url()
    assert exc_info.value.status_code == 500
    assert exc_info.value.code == "DATABASE_NOT_CONFIGURED"


@pytest.mark.anyio
async def test_map_database_error_and_pool_failure_translation() -> None:
    unavailable = map_database_error(psycopg.OperationalError("connection refused"))
    assert unavailable.status_code == 503
    assert unavailable.code == "DATABASE_UNAVAILABLE"

    pool_timeout = map_database_error(PoolTimeout("timed out"))
    assert pool_timeout.status_code == 503
    assert pool_timeout.code == "DATABASE_UNAVAILABLE"

    generic_pg = map_database_error(psycopg.DataError("invalid syntax"))
    assert generic_pg.status_code == 500
    assert generic_pg.code == "DATABASE_ERROR"

    failing_pool = FakePostgresPool()
    failing_pool.fail_on_connect = psycopg.OperationalError("secret_dsn_must_not_leak")
    with pytest.raises(DatabaseServiceError) as exc_info:
        async with get_db_connection(failing_pool):  # type: ignore[arg-type]
            pass
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "DATABASE_UNAVAILABLE"
    assert "secret_dsn_must_not_leak" not in exc_info.value.message


TEST_USER_ID = "aaaaaaaa-0000-0000-0000-000000000001"


@pytest.mark.anyio
async def test_knowledge_base_crud_and_validation() -> None:
    pool = FakePostgresPool()

    with pytest.raises(KnowledgeBaseServiceError) as empty_err:
        await create_knowledge_base("   ", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert empty_err.value.status_code == 400
    assert empty_err.value.code == "INVALID_KNOWLEDGE_BASE_INPUT"

    with pytest.raises(KnowledgeBaseServiceError) as uuid_err:
        await get_knowledge_base("not-a-uuid", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert uuid_err.value.status_code == 400
    assert uuid_err.value.code == "INVALID_KNOWLEDGE_BASE_INPUT"

    first = await create_knowledge_base("Policies", "HR handbooks", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    second = await create_knowledge_base("Engineering", "Architecture docs", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert first["name"] == "Policies"
    assert first["description"] == "HR handbooks"
    assert first["documentCount"] == 0
    assert first["chunkCount"] == 0

    listed = await list_knowledge_bases(user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert [kb["id"] for kb in listed] == [second["id"], first["id"]]

    fetched = await get_knowledge_base(first["id"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert fetched["id"] == first["id"]

    deleted = await delete_knowledge_base(first["id"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert deleted == {"deleted": True, "id": first["id"]}

    with pytest.raises(KnowledgeBaseServiceError) as missing_err:
        await get_knowledge_base(first["id"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert missing_err.value.status_code == 404
    assert missing_err.value.code == "KNOWLEDGE_BASE_NOT_FOUND"


@pytest.mark.anyio
async def test_ingest_txt_and_pdf_documents_and_list_delete() -> None:
    pool = FakePostgresPool()
    kb = await create_knowledge_base("Product KB", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]

    seen_purposes: list[str] = []

    async def mock_embed(payload: EmbeddingProviderInput) -> list[list[float]]:
        seen_purposes.append(payload.task_type)
        return [_unit_vector(1.0, float(idx) * 0.1) for idx, _ in enumerate(payload.values)]

    txt_result = await ingest_document_to_knowledge_base(
        kb["id"],
        DocumentInput(
            content=b"AgentFlow supports persistent PostgreSQL knowledge bases with pgvector.",
            filename="guide.txt",
            mime_type="text/plain",
        ),
        user_id=TEST_USER_ID,
        embed_batch_fn=mock_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert txt_result["filename"] == "guide.txt"
    assert txt_result["fileType"] == "txt"
    assert txt_result["chunkCount"] >= 1
    assert txt_result["dimensions"] == EMBEDDING_DIMENSIONS
    assert seen_purposes == ["RETRIEVAL_DOCUMENT"]

    pdf_bytes = _build_synthetic_pdf("BT /F1 12 Tf 72 720 Td (AgentFlow PDF knowledge base test content.) Tj ET")
    pdf_result = await ingest_document_to_knowledge_base(
        kb["id"],
        DocumentInput(
            content=pdf_bytes,
            filename="spec.pdf",
            mime_type="application/pdf",
        ),
        user_id=TEST_USER_ID,
        embed_batch_fn=mock_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert pdf_result["filename"] == "spec.pdf"
    assert pdf_result["fileType"] == "pdf"
    assert pdf_result["pageCount"] == 1

    docs = await list_knowledge_base_documents(kb["id"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert [doc["filename"] for doc in docs] == ["spec.pdf", "guide.txt"]

    kb_state = await get_knowledge_base(kb["id"], user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    assert kb_state["documentCount"] == 2
    assert kb_state["chunkCount"] == txt_result["chunkCount"] + pdf_result["chunkCount"]

    del_res = await delete_knowledge_base_document(
        kb["id"], txt_result["id"], user_id=TEST_USER_ID, db_pool=pool  # type: ignore[arg-type]
    )
    assert del_res == {
        "deleted": True,
        "id": txt_result["id"],
        "knowledgeBaseId": kb["id"],
    }

    with pytest.raises(KnowledgeBaseServiceError) as doc_missing:
        await delete_knowledge_base_document(
            kb["id"], txt_result["id"], user_id=TEST_USER_ID, db_pool=pool  # type: ignore[arg-type]
        )
    assert doc_missing.value.status_code == 404
    assert doc_missing.value.code == "DOCUMENT_NOT_FOUND"


@pytest.mark.anyio
async def test_ingest_rolls_back_atomically_on_db_failure() -> None:
    pool = FakePostgresPool()
    kb = await create_knowledge_base("Atomic KB", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    pool.fail_on_chunk_insert = psycopg.OperationalError("connection lost mid-transaction")

    async def mock_embed(payload: EmbeddingProviderInput) -> list[list[float]]:
        return [_unit_vector(1.0, 0.0) for _ in payload.values]

    with pytest.raises(DatabaseServiceError) as exc_info:
        await ingest_document_to_knowledge_base(
            kb["id"],
            DocumentInput(
                content=b"This document insert must cleanly roll back if chunk insertion fails.",
                filename="atomic.txt",
                mime_type="text/plain",
            ),
            user_id=TEST_USER_ID,
            embed_batch_fn=mock_embed,
            db_pool=pool,  # type: ignore[arg-type]
        )

    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "DATABASE_UNAVAILABLE"
    assert len(pool.documents) == 0
    assert len(pool.document_chunks) == 0


@pytest.mark.anyio
async def test_ingest_rejects_oversized_chunk_count_before_embedding() -> None:
    pool = FakePostgresPool()
    kb = await create_knowledge_base("Limits KB", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    embed_called = False

    async def mock_embed(payload: EmbeddingProviderInput) -> list[list[float]]:
        nonlocal embed_called
        embed_called = True
        return []

    long_text = ("word " * 600).encode("utf-8")
    with pytest.raises(KnowledgeBaseServiceError) as exc_info:
        await ingest_document_to_knowledge_base(
            kb["id"],
            DocumentInput(content=long_text, filename="big.txt", mime_type="text/plain"),
            user_id=TEST_USER_ID,
            chunk_size=10,
            overlap=0,
            embed_batch_fn=mock_embed,
            db_pool=pool,  # type: ignore[arg-type]
        )

    assert exc_info.value.status_code == 400
    assert exc_info.value.code == "KNOWLEDGE_BASE_LIMIT_EXCEEDED"
    assert embed_called is False


@pytest.mark.anyio
async def test_search_knowledge_base_isolation_and_compatibility(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pool = FakePostgresPool()
    kb_a = await create_knowledge_base("KB Alpha", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    kb_b = await create_knowledge_base("KB Beta", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    empty_kb = await create_knowledge_base("KB Empty", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]

    async def ingest_embed(payload: EmbeddingProviderInput) -> list[list[float]]:
        vectors = []
        for text in payload.values:
            if "alpha" in text.lower():
                vectors.append(_unit_vector(1.0, 0.0))
            else:
                vectors.append(_unit_vector(0.0, 1.0))
        return vectors

    await ingest_document_to_knowledge_base(
        kb_a["id"],
        DocumentInput(content=b"Alpha project architecture uses FastAPI.", filename="alpha.txt", mime_type="text/plain"),
        user_id=TEST_USER_ID,
        embed_batch_fn=ingest_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )
    await ingest_document_to_knowledge_base(
        kb_b["id"],
        DocumentInput(content=b"Beta secret billing details.", filename="beta.txt", mime_type="text/plain"),
        user_id=TEST_USER_ID,
        embed_batch_fn=ingest_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )

    embed_calls: list[str] = []

    async def query_embed(payload: EmbeddingProviderInput) -> list[list[float]]:
        embed_calls.append(payload.task_type)
        return [_unit_vector(1.0, 0.0)]

    empty_res = await search_knowledge_base(
        empty_kb["id"],
        {"query": "FastAPI"},
        user_id=TEST_USER_ID,
        embed_batch_fn=query_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert empty_res["totalResults"] == 0
    assert empty_res["results"] == []
    assert embed_calls == []

    res_a = await search_knowledge_base(
        kb_a["id"],
        {"query": "FastAPI architecture", "topK": 3, "minScore": 0.5},
        user_id=TEST_USER_ID,
        embed_batch_fn=query_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert embed_calls == ["RETRIEVAL_QUERY"]
    assert res_a["totalResults"] == 1
    assert res_a["results"][0]["filename"] == "alpha.txt"
    assert res_a["results"][0]["score"] == pytest.approx(1.0)
    assert any(
        "WHERE dc.knowledge_base_id = %s" in sql and params[1] == kb_a["id"]
        for sql, params in pool.executed_queries
        if "1 - (dc.embedding <=> %s::vector) AS similarity" in sql
    )

    # Incompatible embedding model configured later raises explicit 502 error.
    monkeypatch.setenv("GEMINI_EMBEDDING_MODEL", "different-embedding-model")
    with pytest.raises(RetrievalServiceError) as compat_err:
        await search_knowledge_base(
            kb_a["id"],
            {"query": "FastAPI"},
            user_id=TEST_USER_ID,
            embed_batch_fn=query_embed,
            db_pool=pool,  # type: ignore[arg-type]
        )
    assert compat_err.value.status_code == 502
    assert compat_err.value.code == "VECTOR_COMPATIBILITY_ERROR"


@pytest.mark.anyio
async def test_ask_knowledge_base_grounded_and_error_cases() -> None:
    pool = FakePostgresPool()
    kb = await create_knowledge_base("Grounded KB", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]

    async def fake_embed(payload: EmbeddingProviderInput) -> list[list[float]]:
        if payload.task_type == "RETRIEVAL_QUERY":
            return [_unit_vector(1.0, 0.0)]
        return [_unit_vector(0.95, 0.31) for _ in payload.values]

    doc_res = await ingest_document_to_knowledge_base(
        kb["id"],
        DocumentInput(
            content=b"AgentFlow stores persistent document chunks in Neon PostgreSQL with pgvector.",
            filename="storage.txt",
            mime_type="text/plain",
        ),
        user_id=TEST_USER_ID,
        embed_batch_fn=fake_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )

    async def grounded_llm(prompt: str, system_instruction: str | None) -> LLMResponse:
        assert "storage.txt" in prompt or "Neon PostgreSQL" in prompt
        return LLMResponse(
            text="AgentFlow persists document chunks in Neon PostgreSQL using pgvector [Source 1].",
            model="gemini-2.5-flash",
        )

    ask_res = await ask_knowledge_base(
        kb["id"],
        {"question": "Where are chunks stored?", "topK": 3, "tone": "professional"},
        user_id=TEST_USER_ID,
        generate_fn=grounded_llm,
        embed_batch_fn=fake_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert ask_res["knowledgeBaseId"] == kb["id"]
    assert ask_res["insufficientContext"] is False
    assert ask_res["sourceReferences"] == ["[Source 1]"]
    assert ask_res["usedChunks"] == 1
    assert ask_res["sources"][0]["filename"] == "storage.txt"
    assert ask_res["sources"][0]["documentId"] == doc_res["id"]
    assert ask_res["sources"][0]["cited"] is True

    llm_called = False

    async def should_not_run(prompt: str, system_instruction: str | None) -> LLMResponse:
        nonlocal llm_called
        llm_called = True
        return LLMResponse(text="unused", model="gemini-2.5-flash")

    insufficient = await ask_knowledge_base(
        kb["id"],
        {"question": "Unrelated topic", "minScore": 0.99},
        user_id=TEST_USER_ID,
        generate_fn=should_not_run,
        embed_batch_fn=fake_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert insufficient["insufficientContext"] is True
    assert insufficient["model"] is None
    assert llm_called is False

    async def invalid_citation_llm(prompt: str, system_instruction: str | None) -> LLMResponse:
        return LLMResponse(text="Claim from nowhere [Source 99].", model="gemini-2.5-flash")

    with pytest.raises(RagServiceError) as cite_err:
        await ask_knowledge_base(
            kb["id"],
            {"question": "Where are chunks stored?"},
            user_id=TEST_USER_ID,
            generate_fn=invalid_citation_llm,
            embed_batch_fn=fake_embed,
            db_pool=pool,  # type: ignore[arg-type]
        )
    assert cite_err.value.status_code == 502
    assert cite_err.value.code == "INVALID_SOURCE_REFERENCE"

    async def unavailable_llm(prompt: str, system_instruction: str | None) -> LLMResponse:
        raise LLMServiceError("Provider down", 503, "PROVIDER_UNAVAILABLE")

    with pytest.raises(LLMServiceError) as prov_err:
        await ask_knowledge_base(
            kb["id"],
            {"question": "Where are chunks stored?"},
            user_id=TEST_USER_ID,
            generate_fn=unavailable_llm,
            embed_batch_fn=fake_embed,
            db_pool=pool,  # type: ignore[arg-type]
        )
    assert prov_err.value.status_code == 503
    assert prov_err.value.code == "PROVIDER_UNAVAILABLE"


@pytest.mark.anyio
async def test_kb_count_sql_semantics_avoid_cartesian_product() -> None:
    """Captures exact list/get SQL and executes it in sqlite3 relational SQL to verify counts and user isolation."""
    pool = FakePostgresPool()
    await list_knowledge_bases(user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    list_sql = pool.executed_queries[-1][0].replace("%s", "?")

    dummy_id = str(uuid.uuid4())
    with pytest.raises(KnowledgeBaseServiceError):
        await get_knowledge_base(dummy_id, user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    get_sql = pool.executed_queries[-1][0].replace("%s", "?")

    # Verify structural SQL separation (no simultaneous raw documents + document_chunks joins)
    assert "LEFT JOIN documents d" not in list_sql
    assert "LEFT JOIN documents d" not in get_sql
    assert "COALESCE(doc_counts.document_count, 0)" in list_sql
    assert "COALESCE(chunk_counts.chunk_count, 0)" in list_sql

    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.executescript(
        """
        CREATE TABLE knowledge_bases (
            id TEXT PRIMARY KEY,
            user_id TEXT NULL,
            name TEXT NOT NULL,
            description TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE documents (
            id TEXT PRIMARY KEY,
            knowledge_base_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE
        );
        CREATE TABLE document_chunks (
            id TEXT PRIMARY KEY,
            knowledge_base_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
            document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE
        );
        """
    )
    conn.execute("PRAGMA foreign_keys = ON;")

    kb_empty, kb_one, kb_two, kb_other = "kb-empty", "kb-one", "kb-two", "kb-other-user"
    other_user_id = "bbbbbbbb-0000-0000-0000-000000000002"
    conn.executemany(
        "INSERT INTO knowledge_bases VALUES (?, ?, ?, ?, ?, ?);",
        [
            (kb_empty, TEST_USER_ID, "Empty KB", "", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
            (kb_one, TEST_USER_ID, "One Doc KB", "", "2026-01-02T00:00:00Z", "2026-01-02T00:00:00Z"),
            (kb_two, TEST_USER_ID, "Two Docs KB", "", "2026-01-03T00:00:00Z", "2026-01-03T00:00:00Z"),
            (kb_other, other_user_id, "Other User KB", "", "2026-01-04T00:00:00Z", "2026-01-04T00:00:00Z"),
        ],
    )
    # 1 doc x 3 chunks in kb_one; 2 docs x 5 chunks (= 10 chunks, NOT 20) in kb_two
    conn.executemany(
        "INSERT INTO documents VALUES (?, ?);",
        [("d1", kb_one), ("d2", kb_two), ("d3", kb_two), ("d4", kb_other)],
    )
    chunks = [(f"c-one-{i}", kb_one, "d1") for i in range(3)]
    chunks.extend([(f"c-two-a-{i}", kb_two, "d2") for i in range(5)])
    chunks.extend([(f"c-two-b-{i}", kb_two, "d3") for i in range(5)])
    chunks.extend([(f"c-other-{i}", kb_other, "d4") for i in range(2)])
    conn.executemany("INSERT INTO document_chunks VALUES (?, ?, ?);", chunks)

    rows = [dict(r) for r in conn.execute(list_sql, (TEST_USER_ID, TEST_USER_ID, TEST_USER_ID)).fetchall()]
    by_id = {row["id"]: row for row in rows}
    assert [row["id"] for row in rows] == [kb_two, kb_one, kb_empty]
    assert kb_other not in by_id
    assert (by_id[kb_empty]["document_count"], by_id[kb_empty]["chunk_count"]) == (0, 0)
    assert (by_id[kb_one]["document_count"], by_id[kb_one]["chunk_count"]) == (1, 3)
    assert (by_id[kb_two]["document_count"], by_id[kb_two]["chunk_count"]) == (2, 10)

    single = dict(conn.execute(get_sql, (kb_two, TEST_USER_ID)).fetchone())
    assert (single["document_count"], single["chunk_count"]) == (2, 10)
    assert conn.execute(get_sql, (kb_other, TEST_USER_ID)).fetchone() is None

    # Deleting 1 doc from kb_two updates relational counts accurately (1 doc, 5 chunks)
    conn.execute("DELETE FROM documents WHERE id = ?;", ("d2",))
    after_del = dict(conn.execute(get_sql, (kb_two, TEST_USER_ID)).fetchone())
    assert (after_del["document_count"], after_del["chunk_count"]) == (1, 5)
    conn.close()


@pytest.mark.anyio
async def test_db_pool_configuration_includes_check_connection_and_bounds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from psycopg_pool import AsyncConnectionPool
    from app.db import pool as pool_mod

    await pool_mod.close_db_pool()
    captured: dict[str, Any] = {}

    class SpyPool:
        check_connection = AsyncConnectionPool.check_connection

        def __init__(self, **kwargs: Any) -> None:
            captured["kwargs"] = kwargs
            self.closed = False

        async def open(self, *, wait: bool, timeout: float) -> None:
            captured["open"] = {"wait": wait, "timeout": timeout}

        async def close(self) -> None:
            self.closed = True

    monkeypatch.setenv("DATABASE_URL", "postgresql://user:secret@localhost/agentflow?sslmode=require")
    monkeypatch.setattr(pool_mod, "AsyncConnectionPool", SpyPool)

    try:
        active = await pool_mod.get_db_pool()
        assert active is not None
        kw = captured["kwargs"]
        assert kw["check"] is AsyncConnectionPool.check_connection
        assert kw["min_size"] == pool_mod.DEFAULT_POOL_MIN_SIZE
        assert kw["max_size"] == pool_mod.DEFAULT_POOL_MAX_SIZE
        assert kw["max_idle"] == pool_mod.DEFAULT_POOL_MAX_IDLE
        assert kw["max_lifetime"] == pool_mod.DEFAULT_POOL_MAX_LIFETIME
        assert kw["reconnect_timeout"] == pool_mod.DEFAULT_POOL_RECONNECT_TIMEOUT
        assert kw["open"] is False
        assert captured["open"] == {"wait": True, "timeout": pool_mod.DEFAULT_POOL_TIMEOUT}
    finally:
        await pool_mod.close_db_pool()

    # PoolTimeout during open maps safely to 503 DATABASE_UNAVAILABLE without leaking DSN
    class FailingPool:
        check_connection = AsyncConnectionPool.check_connection

        def __init__(self, **_kwargs: Any) -> None:
            pass

        async def open(self, **_kwargs: Any) -> None:
            raise PoolTimeout("secret_dsn_must_not_appear")

        async def close(self) -> None:
            pass

    monkeypatch.setattr(pool_mod, "AsyncConnectionPool", FailingPool)
    with pytest.raises(DatabaseServiceError) as exc_info:
        await pool_mod.get_db_pool()
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "DATABASE_UNAVAILABLE"
    assert "secret_dsn_must_not_appear" not in exc_info.value.message
    await pool_mod.close_db_pool()


@pytest.mark.anyio
async def test_batch_chunk_insert_uses_executemany_and_preserves_order() -> None:
    pool = FakePostgresPool()
    kb = await create_knowledge_base("Batch KB", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]

    async def mock_embed(payload: EmbeddingProviderInput) -> list[list[float]]:
        return [_unit_vector(1.0, float(idx) * 0.05) for idx, _ in enumerate(payload.values)]

    text = ("Segment data block for batch insertion testing. " * 6).encode("utf-8")
    doc_res = await ingest_document_to_knowledge_base(
        kb["id"],
        DocumentInput(content=text, filename="batch.txt", mime_type="text/plain"),
        user_id=TEST_USER_ID,
        chunk_size=50,
        overlap=0,
        embed_batch_fn=mock_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )

    assert doc_res["chunkCount"] >= 4
    assert len(pool.executemany_calls) == 1
    _sql, batch_rows = pool.executemany_calls[0]
    assert len(batch_rows) == doc_res["chunkCount"]
    assert [ch["chunk_index"] for ch in pool.document_chunks] == list(range(doc_res["chunkCount"]))
    assert all(ch["document_id"] == doc_res["id"] for ch in pool.document_chunks)


@pytest.mark.anyio
async def test_ingest_document_offloads_processing_without_blocking_event_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import asyncio
    from app.ai_core import knowledge_base_service as kb_mod

    pool = FakePostgresPool()
    kb = await create_knowledge_base("NonBlocking KB", user_id=TEST_USER_ID, db_pool=pool)  # type: ignore[arg-type]
    real_process = kb_mod.process_document

    def slow_sync_process(doc_input: DocumentInput, *, chunk_size=None, overlap=None):
        time.sleep(0.12)
        return real_process(doc_input, chunk_size=chunk_size, overlap=overlap)

    monkeypatch.setattr(kb_mod, "process_document", slow_sync_process)

    async def mock_embed(payload: EmbeddingProviderInput) -> list[list[float]]:
        return [_unit_vector(1.0, 0.0) for _ in payload.values]

    ticks = 0
    done = False

    async def background_ticker() -> None:
        nonlocal ticks
        while not done:
            ticks += 1
            await asyncio.sleep(0.01)

    async def run_ingest() -> dict[str, Any]:
        nonlocal done
        try:
            return await ingest_document_to_knowledge_base(
                kb["id"],
                DocumentInput(content=b"Concurrent async execution check.", filename="nb.txt", mime_type="text/plain"),
                user_id=TEST_USER_ID,
                embed_batch_fn=mock_embed,
                db_pool=pool,  # type: ignore[arg-type]
            )
        finally:
            done = True

    ingest_res, _ = await asyncio.gather(run_ingest(), background_ticker())
    assert ingest_res["chunkCount"] == 1
    assert ticks >= 3


@pytest.mark.skipif(
    os.getenv("RUN_POSTGRES_INTEGRATION_TESTS") != "1",
    reason="Opt-in live PostgreSQL integration test; set RUN_POSTGRES_INTEGRATION_TESTS=1 to run.",
)
def test_opt_in_postgres_kb_counts_and_batch_ingest() -> None:
    import asyncio
    import sys
    from app.auth.service import register_user
    from app.db.pool import close_db_pool

    async def _run_integration() -> None:
        if sys.platform == "win32":
            assert isinstance(asyncio.get_running_loop(), asyncio.SelectorEventLoop)

        await close_db_pool()

        async def deterministic_embed(payload: EmbeddingProviderInput) -> list[list[float]]:
            return [_unit_vector(1.0, float(idx) * 0.1) for idx, _ in enumerate(payload.values)]

        user_id: str | None = None
        kb_id: str | None = None
        try:
            reg = await register_user(
                "OptIn PG KB User",
                f"optin-kb-{uuid.uuid4()}@example.test",
                "StrongTestPass123!",
            )
            user_id = reg["user"]["id"]

            kb = await create_knowledge_base(
                f"Phase10.5A-Integration-{uuid.uuid4()}",
                "Isolated opt-in verification KB",
                user_id=user_id,
            )
            kb_id = kb["id"]

            # 1. Verify empty KB counts via detail and list services
            empty_fetched = await get_knowledge_base(kb_id, user_id=user_id)
            assert empty_fetched["documentCount"] == 0
            assert empty_fetched["chunkCount"] == 0
            empty_listed = {row["id"]: row for row in await list_knowledge_bases(user_id=user_id)}
            assert empty_listed[kb_id]["documentCount"] == 0
            assert empty_listed[kb_id]["chunkCount"] == 0

            # 2. Ingest two documents and verify counts via detail and list services
            doc1 = await ingest_document_to_knowledge_base(
                kb_id,
                DocumentInput(
                    content=("Alpha section. " * 12).encode("utf-8"),
                    filename="doc1.txt",
                    mime_type="text/plain",
                ),
                user_id=user_id,
                chunk_size=50,
                overlap=0,
                embed_batch_fn=deterministic_embed,
            )
            doc2 = await ingest_document_to_knowledge_base(
                kb_id,
                DocumentInput(
                    content=("Beta section. " * 12).encode("utf-8"),
                    filename="doc2.txt",
                    mime_type="text/plain",
                ),
                user_id=user_id,
                chunk_size=50,
                overlap=0,
                embed_batch_fn=deterministic_embed,
            )
            expected_chunks = doc1["chunkCount"] + doc2["chunkCount"]
            assert doc1["chunkCount"] >= 2
            assert doc2["chunkCount"] >= 2

            fetched = await get_knowledge_base(kb_id, user_id=user_id)
            assert fetched["documentCount"] == 2
            assert fetched["chunkCount"] == expected_chunks
            listed = {row["id"]: row for row in await list_knowledge_bases(user_id=user_id)}
            assert listed[kb_id]["documentCount"] == 2
            assert listed[kb_id]["chunkCount"] == expected_chunks

            # 3. Delete one document and verify updated counts
            await delete_knowledge_base_document(kb_id, doc1["id"], user_id=user_id)
            after_first = await get_knowledge_base(kb_id, user_id=user_id)
            assert after_first["documentCount"] == 1
            assert after_first["chunkCount"] == doc2["chunkCount"]
            listed_after_first = {row["id"]: row for row in await list_knowledge_bases(user_id=user_id)}
            assert listed_after_first[kb_id]["documentCount"] == 1
            assert listed_after_first[kb_id]["chunkCount"] == doc2["chunkCount"]

            # 4. Delete remaining document and verify zero counts
            await delete_knowledge_base_document(kb_id, doc2["id"], user_id=user_id)
            after_second = await get_knowledge_base(kb_id, user_id=user_id)
            assert after_second["documentCount"] == 0
            assert after_second["chunkCount"] == 0
            listed_after_second = {row["id"]: row for row in await list_knowledge_bases(user_id=user_id)}
            assert listed_after_second[kb_id]["documentCount"] == 0
            assert listed_after_second[kb_id]["chunkCount"] == 0
        finally:
            try:
                if kb_id is not None and user_id is not None:
                    await delete_knowledge_base(kb_id, user_id=user_id)
                if user_id is not None:
                    async with get_db_connection() as conn:
                        async with conn.transaction():
                            await conn.execute("DELETE FROM users WHERE id = %s;", (user_id,))
            finally:
                await close_db_pool()

    loop_factory = asyncio.SelectorEventLoop if sys.platform == "win32" else None
    with asyncio.Runner(loop_factory=loop_factory) as runner:
        runner.run(_run_integration())
