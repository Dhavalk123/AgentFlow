from fastapi.testclient import TestClient
import pytest
from app.ai_core.document_service import MAX_FILE_SIZE_BYTES
from app.ai_core.errors import (
    ExtractorServiceError,
    LLMServiceError,
    RetrievalServiceError,
)
from app.main import app
from tests.test_document_service import _build_synthetic_pdf

client = TestClient(app)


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

