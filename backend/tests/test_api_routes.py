from fastapi.testclient import TestClient
from app.ai_core.document_service import MAX_FILE_SIZE_BYTES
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

