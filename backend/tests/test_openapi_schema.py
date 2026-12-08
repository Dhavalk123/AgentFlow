from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_openapi_paths_tags_and_no_trailing_slash_duplicates() -> None:
    res = client.get("/openapi.json")
    assert res.status_code == 200
    spec = res.json()

    expected_paths = {
        "/api/health",
        "/api/llm/generate",
        "/api/prompts/templates",
        "/api/prompts/render",
        "/api/summarize",
        "/api/extract",
        "/api/documents/process",
        "/api/documents/chunk",
        "/api/embeddings/generate",
        "/api/retrieval/search",
        "/api/rag/ask",
    }
    assert set(spec["paths"].keys()) == expected_paths

    # Verify trailing-slash paths are hidden from OpenAPI while still working at runtime.
    assert "/api/health/" not in spec["paths"]
    assert "/api/summarize/" not in spec["paths"]
    assert "/api/extract/" not in spec["paths"]
    assert client.get("/api/health/").status_code == 200

    tag_names = [tag["name"] for tag in spec["tags"]]
    assert tag_names == [
        "Health",
        "LLM",
        "Prompts",
        "Summarization",
        "Extraction",
        "Documents",
        "Embeddings",
        "Retrieval",
        "RAG",
    ]


def test_json_post_endpoints_have_request_schemas_examples_and_typed_responses() -> None:
    spec = client.get("/openapi.json").json()
    schemas = spec["components"]["schemas"]

    json_post_routes = {
        "/api/llm/generate": ("GenerateTextRequest", "GenerateTextResponse", "LLM"),
        "/api/prompts/render": ("RenderPromptRequest", "RenderPromptResponse", "Prompts"),
        "/api/summarize": ("SummarizeRequest", "SummarizeResponse", "Summarization"),
        "/api/extract": ("ExtractRequest", "ExtractResponse", "Extraction"),
        "/api/documents/chunk": ("ChunkDocumentRequest", "ChunkDocumentResponse", "Documents"),
        "/api/embeddings/generate": ("GenerateEmbeddingRequest", "GenerateEmbeddingResponse", "Embeddings"),
        "/api/retrieval/search": ("RetrievalSearchRequest", "RetrievalSearchResponse", "Retrieval"),
        "/api/rag/ask": ("RagAskRequest", "RagAskResponse", "RAG"),
    }

    for path, (req_name, res_name, expected_tag) in json_post_routes.items():
        operation = spec["paths"][path]["post"]
        assert operation["tags"] == [expected_tag]

        req_ref = operation["requestBody"]["content"]["application/json"]["schema"]["$ref"]
        assert req_ref == f"#/components/schemas/{req_name}"
        assert "example" in schemas[req_name]
        assert len(schemas[req_name]["properties"]) > 0

        res_ref = operation["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        assert res_ref == f"#/components/schemas/{res_name}"
        assert len(schemas[res_name]["properties"]) > 0


def test_get_endpoints_and_multipart_upload_schema() -> None:
    spec = client.get("/openapi.json").json()

    health_op = spec["paths"]["/api/health"]["get"]
    assert health_op["tags"] == ["Health"]
    assert (
        health_op["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/HealthResponse"
    )

    templates_op = spec["paths"]["/api/prompts/templates"]["get"]
    assert templates_op["tags"] == ["Prompts"]
    assert (
        templates_op["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/PromptTemplatesListResponse"
    )

    upload_op = spec["paths"]["/api/documents/process"]["post"]
    assert upload_op["tags"] == ["Documents"]
    multipart_schema = upload_op["requestBody"]["content"]["multipart/form-data"]["schema"]
    assert "file" in multipart_schema["required"]
    assert multipart_schema["properties"]["file"]["format"] == "binary"
    assert "chunkSize" in multipart_schema["properties"]
    assert "overlap" in multipart_schema["properties"]
    assert (
        upload_op["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/DocumentProcessResponse"
    )

    # Confirm Swagger UI HTML renders cleanly.
    docs_res = client.get("/docs")
    assert docs_res.status_code == 200
    assert "SwaggerUIBundle" in docs_res.text

