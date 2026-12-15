from fastapi.testclient import TestClient
import pytest
from app.ai_core.document_service import MAX_FILE_SIZE_BYTES
from app.ai_core.errors import (
    DatabaseServiceError,
    ExtractorServiceError,
    LLMServiceError,
    RetrievalServiceError,
)
from app.ai_core.llm_service import LLMResponse
from app.auth.dependencies import get_current_user
from app.auth.rate_limit import rate_limiter
from app.auth.service import AuthenticatedUser
from app.main import app
from tests.test_document_service import _build_synthetic_pdf

client = TestClient(app)

TEST_AUTH_USER = AuthenticatedUser(
    id="11111111-1111-1111-1111-111111111111",
    name="Test Engineer",
    email="engineer@agentflow.test",
    status="active",
    created_at="2026-12-14T00:00:00.000Z",
    updated_at="2026-12-14T00:00:00.000Z",
)


@pytest.fixture(autouse=True)
def _override_authenticated_user():
    rate_limiter.reset()
    app.dependency_overrides[get_current_user] = lambda: TEST_AUTH_USER
    try:
        yield
    finally:
        app.dependency_overrides.clear()
        rate_limiter.reset()


def test_health_endpoint() -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["message"] == "AgentFlow backend is running"
    assert isinstance(body["timestamp"], str)


def test_malformed_json_returns_400_invalid_json() -> None:
    res = client.post(
        "/api/llm/generate",
        content="{not valid json",
        headers={"Content-Type": "application/json"},
    )
    assert res.status_code == 400
    assert res.json()["code"] == "INVALID_JSON"


def test_prompts_endpoints() -> None:
    list_res = client.get("/api/prompts/templates")
    assert list_res.status_code == 200
    assert [t["id"] for t in list_res.json()["templates"]] == [
        "summarization",
        "extraction",
        "general",
        "rag",
    ]

    render_res = client.post(
        "/api/prompts/render",
        json={
            "templateId": "summarization",
            "params": {
                "text": "AgentFlow automates AI workflows.",
                "length": "short",
                "tone": "concise",
                "format": "bullets",
            },
        },
    )
    assert render_res.status_code == 200
    assert render_res.json()["templateId"] == "summarization"
    assert "<source_data>" in render_res.json()["prompt"]

    bad_res = client.post(
        "/api/prompts/render",
        json={"templateId": "unknown", "params": {}},
    )
    assert bad_res.status_code == 404
    assert bad_res.json()["code"] == "TEMPLATE_NOT_FOUND"


def test_llm_summarize_extract_validation_endpoints() -> None:
    llm_res = client.post("/api/llm/generate", json={"prompt": "   "})
    assert llm_res.status_code == 400
    assert llm_res.json()["code"] == "INVALID_INPUT"

    sum_res = client.post("/api/summarize", json={"text": "Hi", "length": "giant"})
    assert sum_res.status_code == 400
    assert sum_res.json()["code"] == "INVALID_PARAMETERS"

    ext_res = client.post("/api/extract", json={"text": "Alice", "fields": ["__proto__"]})
    assert ext_res.status_code == 400
    assert ext_res.json()["code"] == "INVALID_PARAMETERS"

    ext_bad_type = client.post(
        "/api/extract",
        json={
            "text": "Alice has 5 years.",
            "fields": ["yearsExperience"],
            "fieldTypes": {"yearsExperience": "float"},
        },
    )
    assert ext_bad_type.status_code == 400
    assert ext_bad_type.json()["code"] == "INVALID_PARAMETERS"


def test_documents_chunk_and_process_endpoints() -> None:
    chunk_res = client.post(
        "/api/documents/chunk",
        json={"text": "0123456789abcdefghij", "chunkSize": 10, "overlap": 2},
    )
    assert chunk_res.status_code == 200
    assert chunk_res.json()["chunkCount"] == 3

    txt_res = client.post(
        "/api/documents/process",
        files={"file": ("sample.txt", b"Hello AgentFlow!\n\nSecond paragraph.", "text/plain")},
        data={"chunkSize": "20", "overlap": "5"},
    )
    assert txt_res.status_code == 200
    txt_body = txt_res.json()
    assert txt_body["fileType"] == "txt"
    assert txt_body["pageCount"] is None
    assert txt_body["chunkCount"] >= 2

    pdf_bytes = _build_synthetic_pdf("BT /F1 12 Tf 72 720 Td (AgentFlow PDF OK!) Tj ET")
    pdf_res = client.post(
        "/api/documents/process",
        files={"file": ("doc.pdf", pdf_bytes, "application/pdf")},
    )
    assert pdf_res.status_code == 200
    assert pdf_res.json()["pageCount"] == 1
    assert "AgentFlow PDF OK!" in pdf_res.json()["text"]

    wrong_field = client.post(
        "/api/documents/process",
        files={"document": ("a.txt", b"hello", "text/plain")},
    )
    assert wrong_field.status_code == 400
    assert wrong_field.json()["code"] == "INVALID_UPLOAD"

    bad_ext = client.post(
        "/api/documents/process",
        files={"file": ("a.exe", b"hello", "application/octet-stream")},
    )
    assert bad_ext.status_code == 400
    assert bad_ext.json()["code"] == "UNSUPPORTED_FILE_TYPE"

    oversized = client.post(
        "/api/documents/process",
        files={"file": ("big.txt", b"a" * (MAX_FILE_SIZE_BYTES + 10), "text/plain")},
    )
    assert oversized.status_code == 413
    assert oversized.json()["code"] == "FILE_TOO_LARGE"


def test_embeddings_and_retrieval_validation_endpoints() -> None:
    emb_empty = client.post("/api/embeddings/generate", json={"text": "   "})
    assert emb_empty.status_code == 400
    assert emb_empty.json()["code"] == "INVALID_INPUT"

    emb_purpose = client.post(
        "/api/embeddings/generate", json={"text": "hello", "purpose": "clustering"}
    )
    assert emb_purpose.status_code == 400
    assert emb_purpose.json()["code"] == "INVALID_INPUT"

    ret_query = client.post(
        "/api/retrieval/search", json={"text": "Some text.", "query": "   "}
    )
    assert ret_query.status_code == 400
    assert ret_query.json()["code"] == "INVALID_RETRIEVAL_INPUT"

    ret_limit = client.post(
        "/api/retrieval/search",
        json={"text": "a" * 600, "query": "find", "chunkSize": 10, "overlap": 0},
    )
    assert ret_limit.status_code == 400
    assert ret_limit.json()["code"] == "RETRIEVAL_LIMIT_EXCEEDED"


def test_document_upload_error_cases() -> None:
    # Missing file part in a multipart/form-data request
    missing_file = client.post(
        "/api/documents/process",
        files={"chunkSize": (None, "100")},
    )
    assert missing_file.status_code == 400
    assert missing_file.json()["code"] == "MISSING_FILE"

    # Non-multipart form request
    form_urlencoded = client.post(
        "/api/documents/process",
        data={"chunkSize": "100"},
    )
    assert form_urlencoded.status_code == 400
    assert form_urlencoded.json()["code"] == "INVALID_UPLOAD"

    # Multiple files uploaded under "file"
    multi_files = client.post(
        "/api/documents/process",
        files=[
            ("file", ("one.txt", b"first file", "text/plain")),
            ("file", ("two.txt", b"second file", "text/plain")),
        ],
    )
    assert multi_files.status_code == 400
    assert multi_files.json()["code"] == "INVALID_UPLOAD"

    # Non-multipart request body
    non_multipart = client.post("/api/documents/process", json={"file": "hello"})
    assert non_multipart.status_code == 400
    assert non_multipart.json()["code"] == "INVALID_UPLOAD"

    # Corrupted PDF bytes
    corrupted_pdf = client.post(
        "/api/documents/process",
        files={"file": ("broken.pdf", b"%PDF-1.4\ncorrupted-bytes", "application/pdf")},
    )
    assert corrupted_pdf.status_code == 400
    assert corrupted_pdf.json()["code"] == "CORRUPTED_DOCUMENT"

    # Scanned / image-only PDF without extractable text
    scanned_pdf_bytes = _build_synthetic_pdf("BT ET")
    scanned_pdf = client.post(
        "/api/documents/process",
        files={"file": ("scan.pdf", scanned_pdf_bytes, "application/pdf")},
    )
    assert scanned_pdf.status_code == 422
    assert scanned_pdf.json()["code"] == "OCR_NOT_SUPPORTED"

    # Invalid chunkSize string in multipart form
    bad_chunk_opt = client.post(
        "/api/documents/process",
        files={"file": ("notes.txt", b"Valid text content.", "text/plain")},
        data={"chunkSize": "abc"},
    )
    assert bad_chunk_opt.status_code == 400
    assert bad_chunk_opt.json()["code"] == "INVALID_CHUNK_OPTIONS"


def test_route_service_error_propagation(monkeypatch: pytest.MonkeyPatch) -> None:
    async def raise_rate_limit(*_args, **_kwargs):
        raise LLMServiceError("Rate limited", 429, "RATE_LIMIT")

    monkeypatch.setattr("app.routes.llm.generate_ai_response", raise_rate_limit)
    llm_429 = client.post("/api/llm/generate", json={"prompt": "Hello"})
    assert llm_429.status_code == 429
    assert llm_429.json()["code"] == "RATE_LIMIT"

    async def raise_timeout(*_args, **_kwargs):
        raise LLMServiceError("Timed out", 504, "PROVIDER_TIMEOUT")

    monkeypatch.setattr("app.routes.embeddings.generate_embedding", raise_timeout)
    emb_504 = client.post("/api/embeddings/generate", json={"text": "Hello"})
    assert emb_504.status_code == 504
    assert emb_504.json()["code"] == "PROVIDER_TIMEOUT"

    async def raise_unavailable(*_args, **_kwargs):
        raise LLMServiceError("Temporarily unavailable", 503, "PROVIDER_UNAVAILABLE")

    monkeypatch.setattr("app.routes.summarize.summarize_text", raise_unavailable)
    sum_503 = client.post("/api/summarize", json={"text": "Hello world."})
    assert sum_503.status_code == 503
    assert sum_503.json()["code"] == "PROVIDER_UNAVAILABLE"

    async def raise_invalid_ai_output(*_args, **_kwargs):
        raise ExtractorServiceError("Malformed JSON output")

    monkeypatch.setattr("app.routes.extract.extract_data", raise_invalid_ai_output)
    ext_502 = client.post("/api/extract", json={"text": "Alice", "fields": ["name"]})
    assert ext_502.status_code == 502
    assert ext_502.json()["code"] == "INVALID_AI_OUTPUT"

    async def raise_compat(*_args, **_kwargs):
        raise RetrievalServiceError("Dimension mismatch", 502, "VECTOR_COMPATIBILITY_ERROR")

    monkeypatch.setattr("app.routes.retrieval.retrieve_relevant_chunks", raise_compat)
    ret_502 = client.post(
        "/api/retrieval/search", json={"text": "Some content.", "query": "find"}
    )
    assert ret_502.status_code == 502
    assert ret_502.json()["code"] == "VECTOR_COMPATIBILITY_ERROR"

    async def raise_unexpected(*_args, **_kwargs):
        raise RuntimeError("sensitive internal detail")

    monkeypatch.setattr("app.routes.llm.generate_ai_response", raise_unexpected)
    no_raise_client = TestClient(app, raise_server_exceptions=False)
    res_500 = no_raise_client.post("/api/llm/generate", json={"prompt": "Hello"})
    assert res_500.status_code == 500
    assert res_500.json() == {
        "error": "An unexpected server error occurred.",
        "code": "INTERNAL_ERROR",
    }


def test_rag_endpoint_validation_and_execution(monkeypatch: pytest.MonkeyPatch) -> None:
    # Missing question -> 400 INVALID_RAG_INPUT
    missing_q = client.post("/api/rag/ask", json={"chunks": [{"id": 1, "text": "Hi"}]})
    assert missing_q.status_code == 400
    assert missing_q.json()["code"] == "INVALID_RAG_INPUT"

    # Empty question -> 400 INVALID_RAG_INPUT
    empty_q = client.post(
        "/api/rag/ask", json={"question": "   ", "chunks": [{"id": 1, "text": "Hi"}]}
    )
    assert empty_q.status_code == 400
    assert empty_q.json()["code"] == "INVALID_RAG_INPUT"

    # Invalid chunkSize type -> 400 INVALID_CHUNK_OPTIONS
    bad_chunk = client.post(
        "/api/rag/ask",
        json={"question": "Hi?", "text": "Some text", "chunkSize": "bad"},
    )
    assert bad_chunk.status_code == 400
    assert bad_chunk.json()["code"] == "INVALID_CHUNK_OPTIONS"

    # Mocked successful RAG answer response through FastAPI route
    async def mock_rag(params):
        assert params["question"] == "How does AgentFlow extract PDFs?"
        return {
            "answer": "AgentFlow uses pypdf [Source 1].",
            "sources": [
                {
                    "id": 1,
                    "reference": "[Source 1]",
                    "text": "AgentFlow uses pypdf.",
                    "score": 0.91,
                    "cited": True,
                    "startIndex": 0,
                    "endIndex": 21,
                    "characterCount": 21,
                    "metadata": {"source": "doc.txt"},
                }
            ],
            "sourceReferences": ["[Source 1]"],
            "retrievedChunks": 1,
            "usedChunks": 1,
            "contextCharacterCount": 32,
            "model": "gemini-3.5-flash-lite",
            "insufficientContext": False,
        }

    monkeypatch.setattr("app.routes.rag.answer_question_with_rag", mock_rag)
    ok_res = client.post(
        "/api/rag/ask",
        json={
            "question": "How does AgentFlow extract PDFs?",
            "chunks": [{"id": 1, "text": "AgentFlow uses pypdf."}],
        },
    )
    assert ok_res.status_code == 200
    body = ok_res.json()
    assert body["answer"] == "AgentFlow uses pypdf [Source 1]."
    assert body["insufficientContext"] is False
    assert body["model"] == "gemini-3.5-flash-lite"
    assert body["sourceReferences"] == ["[Source 1]"]


def test_knowledge_base_routes_end_to_end_mocked(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.ai_core.embedding_service import EmbeddingProviderInput
    from app.db.pool import get_db_connection as real_get_db_connection
    from tests.test_knowledge_base_service import FakePostgresPool, _unit_vector

    fake_pool = FakePostgresPool()
    monkeypatch.setattr(
        "app.ai_core.knowledge_base_service.get_db_connection",
        lambda db_pool=None: real_get_db_connection(db_pool or fake_pool),
    )

    async def fake_embed_batch(payload: EmbeddingProviderInput) -> list[list[float]]:
        if payload.task_type == "RETRIEVAL_QUERY":
            return [_unit_vector(1.0, 0.0)]
        return [_unit_vector(0.95, 0.31) for _ in payload.values]

    async def fake_embed_query(text: str, *, purpose: str = "query", **_kwargs):
        from app.ai_core.embedding_service import EmbeddingResult

        return EmbeddingResult(
            embedding=_unit_vector(1.0, 0.0),
            model="gemini-embedding-001",
            dimensions=len(_unit_vector(1.0, 0.0)),
            purpose="query",
        )

    async def fake_embed_docs(texts, *, purpose: str = "document", **_kwargs):
        from app.ai_core.embedding_service import BatchEmbeddingResult

        vecs = await fake_embed_batch(
            EmbeddingProviderInput(
                model_id="gemini-embedding-001",
                values=list(texts),
                task_type="RETRIEVAL_DOCUMENT",
            )
        )
        return BatchEmbeddingResult(
            embeddings=vecs,
            model="gemini-embedding-001",
            dimensions=len(vecs[0]),
            purpose="document",
        )

    async def fake_llm(prompt: str, system_instruction: str | None = None) -> LLMResponse:
        return LLMResponse(
            text="AgentFlow uses pgvector for semantic storage [Source 1].",
            model="gemini-2.5-flash",
        )

    monkeypatch.setattr("app.ai_core.knowledge_base_service.generate_embeddings", fake_embed_docs)
    monkeypatch.setattr("app.ai_core.knowledge_base_service.generate_embedding", fake_embed_query)
    monkeypatch.setattr("app.ai_core.knowledge_base_service.generate_ai_response", fake_llm)

    # 1. Validation: empty name -> 400 INVALID_KNOWLEDGE_BASE_INPUT
    bad_create = client.post("/api/knowledge-bases", json={"name": "   "})
    assert bad_create.status_code == 400
    assert bad_create.json()["code"] == "INVALID_KNOWLEDGE_BASE_INPUT"

    # 2. Create KB -> 201
    create_res = client.post(
        "/api/knowledge-bases",
        json={"name": "Architecture KB", "description": "System notes"},
    )
    assert create_res.status_code == 201
    kb = create_res.json()
    kb_id = kb["id"]
    assert kb["name"] == "Architecture KB"
    assert kb["documentCount"] == 0

    # 3. List & Get KB -> 200; Missing KB -> 404
    list_res = client.get("/api/knowledge-bases")
    assert list_res.status_code == 200
    assert len(list_res.json()["knowledgeBases"]) == 1

    get_res = client.get(f"/api/knowledge-bases/{kb_id}")
    assert get_res.status_code == 200
    assert get_res.json()["id"] == kb_id

    missing_res = client.get("/api/knowledge-bases/00000000-0000-0000-0000-000000000000")
    assert missing_res.status_code == 404
    assert missing_res.json()["code"] == "KNOWLEDGE_BASE_NOT_FOUND"

    # 4. Ingest TXT document -> 201
    ingest_res = client.post(
        f"/api/knowledge-bases/{kb_id}/documents",
        files={"file": ("notes.txt", b"AgentFlow uses pgvector for semantic storage.", "text/plain")},
        data={"chunkSize": "500", "overlap": "50"},
    )
    assert ingest_res.status_code == 201
    doc = ingest_res.json()
    assert doc["filename"] == "notes.txt"
    assert doc["fileType"] == "txt"
    assert doc["chunkCount"] >= 1

    # Invalid chunkSize -> 400 INVALID_CHUNK_OPTIONS
    bad_ingest = client.post(
        f"/api/knowledge-bases/{kb_id}/documents",
        files={"file": ("notes.txt", b"Valid text.", "text/plain")},
        data={"chunkSize": "not-an-int"},
    )
    assert bad_ingest.status_code == 400
    assert bad_ingest.json()["code"] == "INVALID_CHUNK_OPTIONS"

    # 5. List documents -> 200
    docs_res = client.get(f"/api/knowledge-bases/{kb_id}/documents")
    assert docs_res.status_code == 200
    assert len(docs_res.json()["documents"]) == 1

    # 6. Search KB -> 200
    search_res = client.post(
        f"/api/knowledge-bases/{kb_id}/search",
        json={"query": "pgvector storage", "topK": 3, "minScore": 0.1},
    )
    assert search_res.status_code == 200
    assert search_res.json()["totalResults"] == 1
    assert search_res.json()["results"][0]["filename"] == "notes.txt"

    # 7. Ask KB (RAG) -> 200
    ask_res = client.post(
        f"/api/knowledge-bases/{kb_id}/ask",
        json={"question": "What does AgentFlow use?", "topK": 3, "tone": "professional"},
    )
    assert ask_res.status_code == 200
    ask_body = ask_res.json()
    assert ask_body["insufficientContext"] is False
    assert ask_body["sourceReferences"] == ["[Source 1]"]
    assert ask_body["sources"][0]["filename"] == "notes.txt"

    # 8. Delete document & KB -> 200
    del_doc = client.delete(f"/api/knowledge-bases/{kb_id}/documents/{doc['id']}")
    assert del_doc.status_code == 200
    assert del_doc.json()["deleted"] is True

    del_kb = client.delete(f"/api/knowledge-bases/{kb_id}")
    assert del_kb.status_code == 200
    assert del_kb.json()["deleted"] is True


def test_knowledge_base_routes_propagate_database_unavailable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def raise_db_unavailable(*_args, **_kwargs):
        raise DatabaseServiceError(
            "Database is temporarily unavailable. Please try again later.",
            503,
            "DATABASE_UNAVAILABLE",
        )

    monkeypatch.setattr("app.routes.knowledge_bases.list_knowledge_bases", raise_db_unavailable)
    res = client.get("/api/knowledge-bases")
    assert res.status_code == 503
    assert res.json()["code"] == "DATABASE_UNAVAILABLE"


def test_tools_and_agent_run_endpoints(monkeypatch: pytest.MonkeyPatch) -> None:
    tools_res = client.get("/api/tools")
    assert tools_res.status_code == 200
    tools_body = tools_res.json()
    assert tools_body["totalTools"] == 4
    assert [t["name"] for t in tools_body["tools"]] == [
        "summarize_text",
        "extract_structured_data",
        "search_knowledge_base",
        "ask_knowledge_base",
    ]

    # Empty task -> 400 INVALID_AGENT_INPUT
    bad_empty = client.post("/api/agents/run", json={"task": "   "})
    assert bad_empty.status_code == 400
    assert bad_empty.json()["code"] == "INVALID_AGENT_INPUT"

    # Non-integer maxSteps -> 400 INVALID_AGENT_INPUT via Pydantic validation handler
    bad_steps = client.post("/api/agents/run", json={"task": "Hello", "maxSteps": "five"})
    assert bad_steps.status_code == 400
    assert bad_steps.json()["code"] == "INVALID_AGENT_INPUT"

    # Invalid knowledgeBaseId UUID -> 400 INVALID_AGENT_INPUT
    bad_kb = client.post(
        "/api/agents/run", json={"task": "Find policy", "knowledgeBaseId": "bad-id"}
    )
    assert bad_kb.status_code == 400
    assert bad_kb.json()["code"] == "INVALID_AGENT_INPUT"

    # Mocked successful agent execution via FastAPI route
    async def mock_run_agent(params, **_kwargs):
        assert params["task"] == "Find annual leave policy"
        assert params["maxSteps"] == 3
        return {
            "answer": "Employees receive 20 days annual leave [Source 1].",
            "status": "completed",
            "model": "gemini-2.5-flash",
            "knowledgeBaseId": params.get("knowledgeBaseId"),
            "stepsExecuted": 2,
            "totalToolCalls": 1,
            "durationMs": 42,
            "sources": [
                {
                    "chunkId": "chunk-1",
                    "documentId": "doc-1",
                    "filename": "policy.pdf",
                    "chunkIndex": 0,
                    "score": 0.92,
                    "reference": "[Source 1]",
                }
            ],
            "sourceReferences": ["[Source 1]"],
            "trace": [
                {
                    "step": 1,
                    "iteration": 1,
                    "toolName": "ask_knowledge_base",
                    "arguments": {"question": "annual leave policy"},
                    "status": "completed",
                    "resultSummary": "Answered using 1 chunk(s). Sources: [Source 1].",
                    "durationMs": 18,
                    "error": None,
                }
            ],
        }

    monkeypatch.setattr("app.routes.agents.run_agent", mock_run_agent)
    ok_res = client.post(
        "/api/agents/run",
        json={
            "task": "Find annual leave policy",
            "knowledgeBaseId": "11111111-1111-1111-1111-111111111111",
            "maxSteps": 3,
        },
    )
    assert ok_res.status_code == 200
    ok_body = ok_res.json()
    assert ok_body["status"] == "completed"
    assert ok_body["totalToolCalls"] == 1
    assert ok_body["trace"][0]["toolName"] == "ask_knowledge_base"
    assert ok_body["sourceReferences"] == ["[Source 1]"]

    # Propagate provider unavailability -> 503 PROVIDER_UNAVAILABLE (first-turn: no execution field)
    async def raise_provider_down(_params, **_kwargs):
        raise LLMServiceError("AI provider unavailable.", 503, "PROVIDER_UNAVAILABLE")

    monkeypatch.setattr("app.routes.agents.run_agent", raise_provider_down)
    err_res = client.post("/api/agents/run", json={"task": "Run check"})
    assert err_res.status_code == 503
    assert err_res.json() == {
        "error": "AI provider unavailable.",
        "code": "PROVIDER_UNAVAILABLE",
    }

    # Later-turn failure preserves partial execution inside HTTP 503 error response
    async def raise_with_partial_trace(_params, **_kwargs):
        raise LLMServiceError(
            "AI provider unavailable.",
            503,
            "PROVIDER_UNAVAILABLE",
            partial_execution={
                "status": "failed",
                "model": "gemini-2.5-flash",
                "knowledgeBaseId": None,
                "stepsExecuted": 2,
                "totalToolCalls": 1,
                "durationMs": 22,
                "sources": [],
                "sourceReferences": [],
                "trace": [
                    {
                        "step": 1,
                        "iteration": 1,
                        "toolName": "summarize_text",
                        "arguments": {"text": "Input"},
                        "status": "completed",
                        "resultSummary": "Summary",
                        "durationMs": 12,
                        "error": None,
                    }
                ],
                "error": {"code": "PROVIDER_UNAVAILABLE", "message": "AI provider unavailable."},
            },
        )

    monkeypatch.setattr("app.routes.agents.run_agent", raise_with_partial_trace)
    partial_http = client.post("/api/agents/run", json={"task": "Multi-step run"})
    assert partial_http.status_code == 503
    partial_body = partial_http.json()
    assert partial_body["code"] == "PROVIDER_UNAVAILABLE"
    assert partial_body["execution"]["status"] == "failed"
    assert partial_body["execution"]["totalToolCalls"] == 1
    assert partial_body["execution"]["trace"][0]["toolName"] == "summarize_text"


def test_workflow_endpoints_validation_templates_and_execution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    templates_res = client.get("/api/workflows/templates")
    assert templates_res.status_code == 200
    templates_body = templates_res.json()
    assert templates_body["totalTemplates"] == 3
    assert [t["id"] for t in templates_body["templates"]] == [
        "text-summarization",
        "candidate-screening",
        "kb-research-summary",
    ]

    seq_def = templates_body["templates"][0]["definition"]

    val_res = client.post("/api/workflows/validate", json=seq_def)
    assert val_res.status_code == 200
    val_body = val_res.json()
    assert val_body["valid"] is True
    assert val_body["nodeCount"] == 3
    assert val_body["edgeCount"] == 2

    # Invalid workflow (cycle) -> 400 WORKFLOW_CYCLE_DETECTED
    cyclic_def = {
        "name": "Cyclic",
        "entryNode": "start",
        "nodes": [
            {"id": "start", "type": "input", "config": {}},
            {"id": "t1", "type": "tool", "config": {"toolName": "summarize_text", "arguments": {"text": "hi"}}},
            {"id": "end", "type": "output", "config": {"outputs": {"x": "1"}}},
        ],
        "edges": [
            {"source": "start", "target": "t1"},
            {"source": "t1", "target": "start"},
        ],
    }
    bad_val = client.post("/api/workflows/validate", json=cyclic_def)
    assert bad_val.status_code == 400
    assert bad_val.json()["code"] in ("INVALID_WORKFLOW_EDGE", "WORKFLOW_CYCLE_DETECTED")

    # Missing required workflow input -> 400 INVALID_WORKFLOW_INPUT
    missing_input_run = client.post(
        "/api/workflows/run",
        json={"workflow": seq_def, "inputs": {}},
    )
    assert missing_input_run.status_code == 400
    assert missing_input_run.json()["code"] == "INVALID_WORKFLOW_INPUT"

    # Mocked execution of POST /api/workflows/run through FastAPI route
    async def mock_summarize_in_route(params):
        return {
            "summary": "Concise bullet summary.",
            "model": "gemini-2.5-flash",
            "originalWordCount": 8,
            "summaryWordCount": 3,
            "reductionPercentage": 62.5,
        }

    from app.ai_core.builtin_tools import create_default_tool_registry

    mock_registry = create_default_tool_registry(summarize_fn=mock_summarize_in_route)
    monkeypatch.setattr("app.engine.workflow_service.default_tool_registry", mock_registry)

    run_res = client.post(
        "/api/workflows/run",
        json={
            "workflow": seq_def,
            "inputs": {"text": "AgentFlow executes validated deterministic DAG workflows."},
        },
    )
    assert run_res.status_code == 200
    run_body = run_res.json()
    assert run_body["status"] == "completed"
    assert run_body["executedNodes"] == 3
    assert run_body["finalOutput"]["summary"] == "Concise bullet summary."
    assert [step["nodeId"] for step in run_body["trace"]] == ["start", "summarize", "finish"]


@pytest.mark.anyio
async def test_documents_process_route_uses_asyncio_to_thread(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import asyncio
    import threading
    from app.routes import documents as docs_route

    caller_thread_id = threading.get_ident()
    worker_thread_ids: list[int] = []
    real_process = docs_route.process_document

    def tracked_process(doc_input, *, chunk_size=None, overlap=None):
        worker_thread_ids.append(threading.get_ident())
        return real_process(doc_input, chunk_size=chunk_size, overlap=overlap)

    monkeypatch.setattr(docs_route, "process_document", tracked_process)

    # Invoke the async route handler directly on the active asyncio loop
    class _FakeUploadRequest:
        headers = {"content-type": "multipart/form-data; boundary=x"}

    from app.middleware.upload import UploadedDocumentPayload

    async def fake_extract(_request):
        return UploadedDocumentPayload(
            content=b"Threaded document processing test.",
            filename="threaded.txt",
            mime_type="text/plain",
            form_fields={},
        )

    monkeypatch.setattr(docs_route, "extract_single_upload", fake_extract)
    res = await docs_route.process_document_route(_FakeUploadRequest(), TEST_AUTH_USER)  # type: ignore[arg-type]
    assert res.fileType == "txt"
    assert len(worker_thread_ids) == 1
    assert worker_thread_ids[0] != caller_thread_id


def test_persistent_workflow_run_routes_lifecycle_and_validation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import time
    from app.ai_core.builtin_tools import create_default_tool_registry
    from app.db.pool import get_db_connection as real_get_db_connection
    from tests.test_workflow_run_service import FakeWorkflowPostgresPool

    fake_pool = FakeWorkflowPostgresPool()
    monkeypatch.setattr(
        "app.engine.workflow_run_service.get_db_connection",
        lambda db_pool=None: real_get_db_connection(db_pool or fake_pool),
    )

    async def mock_summarize(params):
        return {
            "summary": f"Persistent summary: {params['text'][:30]}",
            "model": "mock-gemini",
            "originalWordCount": 6,
            "summaryWordCount": 4,
            "reductionPercentage": 33.3,
        }

    mock_registry = create_default_tool_registry(summarize_fn=mock_summarize)
    monkeypatch.setattr(
        "app.engine.workflow_run_manager.default_tool_registry", mock_registry
    )

    seq_def = client.get("/api/workflows/templates").json()["templates"][0]["definition"]

    with TestClient(app) as live_client:
        # Invalid input -> 400 INVALID_WORKFLOW_INPUT
        bad_submit = live_client.post(
            "/api/workflows/runs",
            json={"workflow": seq_def, "inputs": {}},
        )
        assert bad_submit.status_code == 400
        assert bad_submit.json()["code"] == "INVALID_WORKFLOW_INPUT"

        # Invalid status filter and invalid UUID -> 400
        bad_filter = live_client.get("/api/workflows/runs?status=bogus")
        assert bad_filter.status_code == 400
        assert bad_filter.json()["code"] == "INVALID_WORKFLOW_INPUT"

        bad_uuid = live_client.get("/api/workflows/runs/not-a-uuid")
        assert bad_uuid.status_code == 400

        # Nonexistent run -> 404 WORKFLOW_RUN_NOT_FOUND
        missing_id = "00000000-0000-0000-0000-000000000001"
        assert live_client.get(f"/api/workflows/runs/{missing_id}").status_code == 404
        assert live_client.get(f"/api/workflows/runs/{missing_id}/steps").status_code == 404
        assert live_client.post(f"/api/workflows/runs/{missing_id}/cancel").status_code == 404

        # Valid submission -> 202 Accepted
        submit_res = live_client.post(
            "/api/workflows/runs",
            json={
                "workflow": seq_def,
                "inputs": {"text": "AgentFlow background execution run test input."},
            },
        )
        assert submit_res.status_code == 202
        submit_body = submit_res.json()
        run_id = submit_body["runId"]
        assert submit_body["status"] == "queued"

        # Wait briefly for background worker to finish
        detail_body = None
        for _ in range(40):
            detail_res = live_client.get(f"/api/workflows/runs/{run_id}")
            assert detail_res.status_code == 200
            detail_body = detail_res.json()
            if detail_body["status"] == "completed":
                break
            time.sleep(0.02)

        assert detail_body is not None and detail_body["status"] == "completed"
        assert detail_body["executedNodes"] == 3
        assert detail_body["finalOutput"]["summary"].startswith("Persistent summary:")

        # Lightweight listing & status filter
        list_res = live_client.get("/api/workflows/runs?status=completed&limit=10&offset=0")
        assert list_res.status_code == 200
        list_body = list_res.json()
        assert list_body["total"] == 1
        assert list_body["runs"][0]["id"] == run_id
        assert "workflowDefinition" not in list_body["runs"][0]
        assert "finalOutput" not in list_body["runs"][0]

        # Persisted steps in execution order
        steps_res = live_client.get(f"/api/workflows/runs/{run_id}/steps")
        assert steps_res.status_code == 200
        steps_body = steps_res.json()
        assert steps_body["totalSteps"] == 3
        assert [s["nodeId"] for s in steps_body["steps"]] == ["start", "summarize", "finish"]

        # Terminal cancel is safe and preserves completed state
        cancel_res = live_client.post(f"/api/workflows/runs/{run_id}/cancel")
        assert cancel_res.status_code == 200
        assert cancel_res.json()["status"] == "completed"

    # OpenAPI schema contains new run management paths cleanly
    schema = client.get("/openapi.json").json()
    for path in (
        "/api/workflows/runs",
        "/api/workflows/runs/{run_id}",
        "/api/workflows/runs/{run_id}/steps",
        "/api/workflows/runs/{run_id}/cancel",
    ):
        assert path in schema["paths"]


def test_agent_team_endpoints_templates_validation_and_execution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tpl_res = client.get("/api/agent-teams/templates")
    assert tpl_res.status_code == 200
    tpl_body = tpl_res.json()
    assert tpl_body["totalTemplates"] == 3
    assert [t["id"] for t in tpl_body["templates"]] == [
        "research-and-review",
        "customer-support",
        "document-analysis",
    ]

    doc_team = tpl_body["templates"][2]["definition"]

    val_res = client.post("/api/agent-teams/validate", json=doc_team)
    assert val_res.status_code == 200
    val_body = val_res.json()
    assert val_body["valid"] is True
    assert val_body["agentCount"] == 3
    assert val_body["agentIds"] == ["extractor", "analyst", "summarizer"]

    # Invalid team (unknown tool) -> 400 UNKNOWN_TOOL
    bad_team = {
        "name": "Bad Team",
        "agents": [
            {
                "id": "a1",
                "name": "Agent 1",
                "role": "Test",
                "instructions": "Test",
                "allowedTools": ["nonexistent_tool"],
            }
        ],
    }
    bad_val = client.post("/api/agent-teams/validate", json=bad_team)
    assert bad_val.status_code == 400
    assert bad_val.json()["code"] == "UNKNOWN_TOOL"

    # Empty task -> 400 INVALID_AGENT_TEAM
    bad_run = client.post("/api/agent-teams/run", json={"team": doc_team, "task": "   "})
    assert bad_run.status_code == 400
    assert bad_run.json()["code"] == "INVALID_AGENT_TEAM"

    async def mock_run_team(team_payload, task_text, **_kwargs):
        assert team_payload["name"] == "Document Analysis Team"
        assert "Q4 release" in task_text
        return {
            "teamName": "Document Analysis Team",
            "status": "completed",
            "finalAnswer": "Executive summary of Q4 release readiness.",
            "knowledgeBaseId": None,
            "agentResults": [
                {
                    "agentId": "extractor",
                    "name": "Information Extraction Agent",
                    "role": "Structured Extractor",
                    "status": "completed",
                    "model": "gemini-2.5-flash",
                    "answer": "Extracted launch target Jan 15.",
                    "allowedTools": ["extract_structured_data"],
                    "stepsExecuted": 2,
                    "totalToolCalls": 1,
                    "durationMs": 12,
                    "handoffMetadata": None,
                    "sources": [],
                    "sourceReferences": [],
                    "trace": [],
                    "error": None,
                }
            ],
            "agentsExecuted": 1,
            "totalStepsExecuted": 2,
            "totalToolCalls": 1,
            "durationMs": 15,
            "sources": [],
            "sourceReferences": [],
            "error": None,
        }

    monkeypatch.setattr("app.routes.agent_teams.run_agent_team", mock_run_team)
    run_res = client.post(
        "/api/agent-teams/run",
        json={"team": doc_team, "task": "Analyze Q4 release readiness."},
    )
    assert run_res.status_code == 200
    run_body = run_res.json()
    assert run_body["status"] == "completed"
    assert run_body["teamName"] == "Document Analysis Team"
    assert run_body["agentsExecuted"] == 1
    assert run_body["finalAnswer"] == "Executive summary of Q4 release readiness."


def test_execution_history_routes_integration_and_validation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.db.pool import get_db_connection as real_get_db_connection
    from tests.test_execution_history_service import FakeExecutionPostgresPool

    fake_pool = FakeExecutionPostgresPool()
    monkeypatch.setenv("DATABASE_URL", "postgresql://fake:fake@localhost/fake")
    monkeypatch.setattr(
        "app.ai_core.execution_history_service.get_db_connection",
        lambda db_pool=None: real_get_db_connection(db_pool or fake_pool),
    )

    # Seed one persistent workflow run directly in fake workflow_runs owned by TEST_AUTH_USER
    wr_id = fake_pool.seed_workflow_run(
        user_id=TEST_AUTH_USER.id,
        workflow_name="Persistent Seed Flow",
        status="completed",
        duration_ms=45,
        final_output={"summary": "Persistent output"},
    )

    async def mock_summarize(_params):
        return {
            "summary": "Summarized output text.",
            "model": "gemini-2.5-flash",
            "originalWordCount": 10,
            "summaryWordCount": 3,
            "reductionPercentage": 70.0,
        }

    async def mock_agent(_params, **_kwargs):
        return {
            "answer": "Agent completed task.",
            "status": "completed",
            "model": "gemini-2.5-flash",
            "knowledgeBaseId": None,
            "stepsExecuted": 1,
            "totalToolCalls": 0,
            "durationMs": 12,
            "sources": [],
            "sourceReferences": [],
            "trace": [],
        }

    async def mock_extract(_params):
        return {
            "data": {"name": "Alice", "years": 5},
            "model": "gemini-2.5-flash",
            "requestedFields": ["name", "years"],
            "extractedFields": 2,
            "missingFields": [],
        }

    monkeypatch.setattr("app.routes.summarize.summarize_text", mock_summarize)
    monkeypatch.setattr("app.routes.extract.extract_data", mock_extract)
    monkeypatch.setattr("app.routes.agents.run_agent", mock_agent)

    assert (
        client.post(
            "/api/summarize",
            json={"text": "AgentFlow builds modular AI pipelines in Python and FastAPI."},
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/api/extract",
            json={"text": "Alice has 5 years experience.", "fields": ["name", "years"]},
        ).status_code
        == 200
    )
    assert client.post("/api/agents/run", json={"task": "Say hello"}).status_code == 200

    # List unified executions -> contains summarize, extract, agent, and persistent workflow_run!
    list_res = client.get("/api/executions?limit=10&offset=0")
    assert list_res.status_code == 200
    list_body = list_res.json()
    assert list_body["total"] == 4
    types_seen = {item["executionType"] for item in list_body["executions"]}
    assert types_seen == {"summarization", "extraction", "agent", "workflow"}
    extract_rec = next(e for e in list_body["executions"] if e["executionType"] == "extraction")
    assert extract_rec["status"] == "completed"
    assert extract_rec["metrics"]["extractedFieldCount"] == 2

    # Stats endpoint works cleanly (must not collide with /{execution_id}!)
    stats_res = client.get("/api/executions/stats")
    assert stats_res.status_code == 200
    stats_body = stats_res.json()
    assert stats_body["totalExecutions"] == 4
    assert stats_body["successfulExecutions"] == 4
    assert stats_body["countsByType"] == {
        "summarization": 1,
        "extraction": 1,
        "agent": 1,
        "workflow": 1,
    }

    # Detail lookup works both for execution_records and workflow_runs ID
    wr_detail = client.get(f"/api/executions/{wr_id}")
    assert wr_detail.status_code == 200
    assert wr_detail.json()["workflowRunId"] == wr_id

    # Validation and 404 errors
    assert client.get("/api/executions?executionType=unknown").status_code == 400
    assert client.get("/api/executions/not-a-uuid").status_code == 400
    assert (
        client.get("/api/executions/00000000-0000-0000-0000-000000000099").status_code
        == 404
    )

    # DB failure on /api/executions propagates 503 DATABASE_UNAVAILABLE
    async def raise_db_down(*_args, **_kwargs):
        raise DatabaseServiceError("DB down", 503, "DATABASE_UNAVAILABLE")

    monkeypatch.setattr("app.routes.executions.list_executions", raise_db_down)
    db_err_res = client.get("/api/executions")
    assert db_err_res.status_code == 503
    assert db_err_res.json()["code"] == "DATABASE_UNAVAILABLE"
