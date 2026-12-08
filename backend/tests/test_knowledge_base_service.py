from contextlib import asynccontextmanager
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import math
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

    async def execute(self, sql: str, params: tuple[Any, ...] | None = None) -> _FakeResult:
        return self._pool._execute(sql, params or ())


class FakePostgresPool:
    """In-memory transactional PostgreSQL + pgvector simulator for offline tests."""

    def __init__(self) -> None:
        self.knowledge_bases: dict[str, dict[str, Any]] = {}
        self.documents: dict[str, dict[str, Any]] = {}
        self.document_chunks: list[dict[str, Any]] = []
        self.executed_queries: list[tuple[str, tuple[Any, ...]]] = []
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

    def _execute(self, sql: str, params: tuple[Any, ...]) -> _FakeResult:
        normalized = " ".join(sql.split())
        self.executed_queries.append((normalized, params))

        if normalized.startswith("INSERT INTO knowledge_bases"):
            now = self._next_now()
            kb_id = str(uuid.uuid4())
            record = {
                "id": kb_id,
                "name": params[0],
                "description": params[1],
                "created_at": now,
                "updated_at": now,
            }
            self.knowledge_bases[kb_id] = record
            return _FakeResult([dict(record)])

        if "FROM knowledge_bases kb" in normalized and "WHERE kb.id = %s" in normalized:
            kb_id = params[0]
            kb = self.knowledge_bases.get(kb_id)
            if kb is None:
                return _FakeResult([])
            return _FakeResult([self._with_counts(kb)])

        if "FROM knowledge_bases kb" in normalized:
            items = [
                self._with_counts(kb)
                for kb in sorted(
                    self.knowledge_bases.values(),
                    key=lambda row: row["created_at"],
                    reverse=True,
                )
            ]
            return _FakeResult(items)

        if normalized == "SELECT id FROM knowledge_bases WHERE id = %s;":
            kb_id = params[0]
            if kb_id not in self.knowledge_bases:
                return _FakeResult([])
            return _FakeResult([{"id": kb_id}])

        if normalized.startswith("DELETE FROM knowledge_bases WHERE id = %s"):
            kb_id = params[0]
            if kb_id not in self.knowledge_bases:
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

        if "FROM documents WHERE knowledge_base_id = %s" in normalized:
            kb_id = params[0]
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

        if normalized.startswith("DELETE FROM documents WHERE id = %s AND knowledge_base_id = %s"):
            doc_id, kb_id = params[0], params[1]
            doc = self.documents.get(doc_id)
            if doc is None or doc["knowledge_base_id"] != kb_id:
                return _FakeResult([])
            del self.documents[doc_id]
            self.document_chunks = [
                ch for ch in self.document_chunks if ch["document_id"] != doc_id
            ]
            return _FakeResult([{"id": doc_id}])

        if normalized.startswith("SELECT DISTINCT embedding_model FROM document_chunks"):
            kb_id = params[0]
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
            model = params[2]
            has_min_score = "AND (1 - (dc.embedding <=> %s::vector)) >= %s" in normalized
            min_score = float(params[4]) if has_min_score else None
            limit = int(params[6] if has_min_score else params[4])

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


@pytest.mark.anyio
async def test_knowledge_base_crud_and_validation() -> None:
    pool = FakePostgresPool()

    with pytest.raises(KnowledgeBaseServiceError) as empty_err:
        await create_knowledge_base("   ", db_pool=pool)  # type: ignore[arg-type]
    assert empty_err.value.status_code == 400
    assert empty_err.value.code == "INVALID_KNOWLEDGE_BASE_INPUT"

    with pytest.raises(KnowledgeBaseServiceError) as uuid_err:
        await get_knowledge_base("not-a-uuid", db_pool=pool)  # type: ignore[arg-type]
    assert uuid_err.value.status_code == 400
    assert uuid_err.value.code == "INVALID_KNOWLEDGE_BASE_INPUT"

    first = await create_knowledge_base("Policies", "HR handbooks", db_pool=pool)  # type: ignore[arg-type]
    second = await create_knowledge_base("Engineering", "Architecture docs", db_pool=pool)  # type: ignore[arg-type]
    assert first["name"] == "Policies"
    assert first["description"] == "HR handbooks"
    assert first["documentCount"] == 0
    assert first["chunkCount"] == 0

    listed = await list_knowledge_bases(db_pool=pool)  # type: ignore[arg-type]
    assert [kb["id"] for kb in listed] == [second["id"], first["id"]]

    fetched = await get_knowledge_base(first["id"], db_pool=pool)  # type: ignore[arg-type]
    assert fetched["id"] == first["id"]

    deleted = await delete_knowledge_base(first["id"], db_pool=pool)  # type: ignore[arg-type]
    assert deleted == {"deleted": True, "id": first["id"]}

    with pytest.raises(KnowledgeBaseServiceError) as missing_err:
        await get_knowledge_base(first["id"], db_pool=pool)  # type: ignore[arg-type]
    assert missing_err.value.status_code == 404
    assert missing_err.value.code == "KNOWLEDGE_BASE_NOT_FOUND"


@pytest.mark.anyio
async def test_ingest_txt_and_pdf_documents_and_list_delete() -> None:
    pool = FakePostgresPool()
    kb = await create_knowledge_base("Product KB", db_pool=pool)  # type: ignore[arg-type]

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
        embed_batch_fn=mock_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert pdf_result["filename"] == "spec.pdf"
    assert pdf_result["fileType"] == "pdf"
    assert pdf_result["pageCount"] == 1

    docs = await list_knowledge_base_documents(kb["id"], db_pool=pool)  # type: ignore[arg-type]
    assert [doc["filename"] for doc in docs] == ["spec.pdf", "guide.txt"]

    kb_state = await get_knowledge_base(kb["id"], db_pool=pool)  # type: ignore[arg-type]
    assert kb_state["documentCount"] == 2
    assert kb_state["chunkCount"] == txt_result["chunkCount"] + pdf_result["chunkCount"]

    del_res = await delete_knowledge_base_document(
        kb["id"], txt_result["id"], db_pool=pool  # type: ignore[arg-type]
    )
    assert del_res == {
        "deleted": True,
        "id": txt_result["id"],
        "knowledgeBaseId": kb["id"],
    }

    with pytest.raises(KnowledgeBaseServiceError) as doc_missing:
        await delete_knowledge_base_document(
            kb["id"], txt_result["id"], db_pool=pool  # type: ignore[arg-type]
        )
    assert doc_missing.value.status_code == 404
    assert doc_missing.value.code == "DOCUMENT_NOT_FOUND"


@pytest.mark.anyio
async def test_ingest_rolls_back_atomically_on_db_failure() -> None:
    pool = FakePostgresPool()
    kb = await create_knowledge_base("Atomic KB", db_pool=pool)  # type: ignore[arg-type]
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
    kb = await create_knowledge_base("Limits KB", db_pool=pool)  # type: ignore[arg-type]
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
    kb_a = await create_knowledge_base("KB Alpha", db_pool=pool)  # type: ignore[arg-type]
    kb_b = await create_knowledge_base("KB Beta", db_pool=pool)  # type: ignore[arg-type]
    empty_kb = await create_knowledge_base("KB Empty", db_pool=pool)  # type: ignore[arg-type]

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
        embed_batch_fn=ingest_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )
    await ingest_document_to_knowledge_base(
        kb_b["id"],
        DocumentInput(content=b"Beta secret billing details.", filename="beta.txt", mime_type="text/plain"),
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
        embed_batch_fn=query_embed,
        db_pool=pool,  # type: ignore[arg-type]
    )
    assert empty_res["totalResults"] == 0
    assert empty_res["results"] == []
    assert embed_calls == []

    res_a = await search_knowledge_base(
        kb_a["id"],
        {"query": "FastAPI architecture", "topK": 3, "minScore": 0.5},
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
            embed_batch_fn=query_embed,
            db_pool=pool,  # type: ignore[arg-type]
        )
    assert compat_err.value.status_code == 502
    assert compat_err.value.code == "VECTOR_COMPATIBILITY_ERROR"


@pytest.mark.anyio
async def test_ask_knowledge_base_grounded_and_error_cases() -> None:
    pool = FakePostgresPool()
    kb = await create_knowledge_base("Grounded KB", db_pool=pool)  # type: ignore[arg-type]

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
            generate_fn=unavailable_llm,
            embed_batch_fn=fake_embed,
            db_pool=pool,  # type: ignore[arg-type]
        )
    assert prov_err.value.status_code == 503
    assert prov_err.value.code == "PROVIDER_UNAVAILABLE"
