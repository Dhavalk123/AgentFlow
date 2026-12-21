from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_openapi_paths_tags_and_no_trailing_slash_duplicates() -> None:
    res = client.get("/openapi.json")
    assert res.status_code == 200
    spec = res.json()

    expected_paths = {
        "/api/health",
        "/api/auth/registration-policy",
        "/api/auth/register",
        "/api/auth/login",
        "/api/auth/refresh",
        "/api/auth/logout",
        "/api/auth/me",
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
        "/api/knowledge-bases",
        "/api/knowledge-bases/{kb_id}",
        "/api/knowledge-bases/{kb_id}/documents",
        "/api/knowledge-bases/{kb_id}/documents/{document_id}",
        "/api/knowledge-bases/{kb_id}/search",
        "/api/knowledge-bases/{kb_id}/ask",
        "/api/tools",
        "/api/agents/run",
        "/api/agent-teams/templates",
        "/api/agent-teams/validate",
        "/api/agent-teams/run",
        "/api/agent-teams/saved",
        "/api/agent-teams/saved/{saved_id}",
        "/api/workflows/templates",
        "/api/workflows/validate",
        "/api/workflows/run",
        "/api/workflows/runs",
        "/api/workflows/runs/{run_id}",
        "/api/workflows/runs/{run_id}/steps",
        "/api/workflows/runs/{run_id}/cancel",
        "/api/workflows/saved",
        "/api/workflows/saved/{saved_id}",
        "/api/executions",
        "/api/executions/stats",
        "/api/executions/{execution_id}",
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
        "Authentication",
        "LLM",
        "Prompts",
        "Summarization",
        "Extraction",
        "Documents",
        "Embeddings",
        "Retrieval",
        "RAG",
        "Knowledge Bases",
        "Tools",
        "Agents",
        "Agent Teams",
        "Workflows",
        "Executions",
    ]


def test_json_post_endpoints_have_request_schemas_examples_and_typed_responses() -> None:
    spec = client.get("/openapi.json").json()
    schemas = spec["components"]["schemas"]

    json_post_routes = {
        "/api/llm/generate": ("GenerateTextRequest", "GenerateTextResponse", "LLM", "200"),
        "/api/prompts/render": ("RenderPromptRequest", "RenderPromptResponse", "Prompts", "200"),
        "/api/summarize": ("SummarizeRequest", "SummarizeResponse", "Summarization", "200"),
        "/api/extract": ("ExtractRequest", "ExtractResponse", "Extraction", "200"),
        "/api/documents/chunk": ("ChunkDocumentRequest", "ChunkDocumentResponse", "Documents", "200"),
        "/api/embeddings/generate": ("GenerateEmbeddingRequest", "GenerateEmbeddingResponse", "Embeddings", "200"),
        "/api/retrieval/search": ("RetrievalSearchRequest", "RetrievalSearchResponse", "Retrieval", "200"),
        "/api/rag/ask": ("RagAskRequest", "RagAskResponse", "RAG", "200"),
        "/api/knowledge-bases": ("KnowledgeBaseCreateRequest", "KnowledgeBaseResponse", "Knowledge Bases", "201"),
        "/api/knowledge-bases/{kb_id}/search": (
            "KnowledgeBaseSearchRequest",
            "KnowledgeBaseSearchResponse",
            "Knowledge Bases",
            "200",
        ),
        "/api/knowledge-bases/{kb_id}/ask": (
            "KnowledgeBaseAskRequest",
            "KnowledgeBaseAskResponse",
            "Knowledge Bases",
            "200",
        ),
        "/api/agents/run": ("AgentRunRequest", "AgentRunResponse", "Agents", "200"),
        "/api/agent-teams/validate": (
            "AgentTeamDefinitionSchema",
            "AgentTeamValidateResponse",
            "Agent Teams",
            "200",
        ),
        "/api/agent-teams/run": ("AgentTeamRunRequest", "AgentTeamRunResponse", "Agent Teams", "200"),
        "/api/workflows/validate": (
            "WorkflowDefinitionSchema",
            "WorkflowValidateResponse",
            "Workflows",
            "200",
        ),
        "/api/workflows/run": ("WorkflowRunRequest", "WorkflowRunResponse", "Workflows", "200"),
        "/api/workflows/runs": ("WorkflowRunRequest", "WorkflowRunSubmitResponse", "Workflows", "202"),
    }

    for path, (req_name, res_name, expected_tag, expected_status) in json_post_routes.items():
        operation = spec["paths"][path]["post"]
        assert operation["tags"] == [expected_tag]

        req_ref = operation["requestBody"]["content"]["application/json"]["schema"]["$ref"]
        assert req_ref == f"#/components/schemas/{req_name}"
        assert "example" in schemas[req_name]
        assert len(schemas[req_name]["properties"]) > 0

        res_ref = operation["responses"][expected_status]["content"]["application/json"]["schema"]["$ref"]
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

    kb_upload_op = spec["paths"]["/api/knowledge-bases/{kb_id}/documents"]["post"]
    assert kb_upload_op["tags"] == ["Knowledge Bases"]
    kb_multipart = kb_upload_op["requestBody"]["content"]["multipart/form-data"]["schema"]
    assert "file" in kb_multipart["required"]
    assert kb_multipart["properties"]["file"]["format"] == "binary"
    assert (
        kb_upload_op["responses"]["201"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/KnowledgeBaseIngestResponse"
    )

    kb_list_op = spec["paths"]["/api/knowledge-bases"]["get"]
    assert kb_list_op["tags"] == ["Knowledge Bases"]
    assert (
        kb_list_op["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/KnowledgeBaseListResponse"
    )

    tools_list_op = spec["paths"]["/api/tools"]["get"]
    assert tools_list_op["tags"] == ["Tools"]
    assert (
        tools_list_op["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/ToolListResponse"
    )

    wf_templates_op = spec["paths"]["/api/workflows/templates"]["get"]
    assert wf_templates_op["tags"] == ["Workflows"]
    assert (
        wf_templates_op["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/WorkflowTemplateListResponse"
    )

    team_templates_op = spec["paths"]["/api/agent-teams/templates"]["get"]
    assert team_templates_op["tags"] == ["Agent Teams"]
    assert (
        team_templates_op["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/AgentTeamTemplateListResponse"
    )

    exec_list_op = spec["paths"]["/api/executions"]["get"]
    assert exec_list_op["tags"] == ["Executions"]
    assert (
        exec_list_op["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/ExecutionListResponse"
    )

    exec_stats_op = spec["paths"]["/api/executions/stats"]["get"]
    assert exec_stats_op["tags"] == ["Executions"]
    assert (
        exec_stats_op["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/ExecutionStatsResponse"
    )

    exec_detail_op = spec["paths"]["/api/executions/{execution_id}"]["get"]
    assert exec_detail_op["tags"] == ["Executions"]
    assert (
        exec_detail_op["responses"]["200"]["content"]["application/json"]["schema"]["$ref"]
        == "#/components/schemas/ExecutionDetailResponse"
    )

    # Confirm HTTPBearer scheme and Swagger UI HTML render cleanly.
    assert "HTTPBearer" in spec["components"].get("securitySchemes", {})
    docs_res = client.get("/docs")
    assert docs_res.status_code == 200
    assert "SwaggerUIBundle" in docs_res.text

