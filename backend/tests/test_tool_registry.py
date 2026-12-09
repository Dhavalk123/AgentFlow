import pytest
from app.ai_core.builtin_tools import create_default_tool_registry, default_tool_registry
from app.ai_core.errors import ToolRegistryError
from app.ai_core.tool_registry import ToolDefinition, ToolExecutionContext, ToolRegistry


def test_default_tool_registry_discovery_and_declarations() -> None:
    all_names = [tool.name for tool in default_tool_registry.list_tools(include_kb_tools=True)]
    assert all_names == [
        "summarize_text",
        "extract_structured_data",
        "search_knowledge_base",
        "ask_knowledge_base",
    ]

    non_kb_names = [
        tool.name for tool in default_tool_registry.list_tools(include_kb_tools=False)
    ]
    assert non_kb_names == ["summarize_text", "extract_structured_data"]

    specs = default_tool_registry.to_public_specs()
    assert len(specs) == 4
    assert all("inputSchema" in spec and "description" in spec for spec in specs)

    declarations = default_tool_registry.to_gemini_declarations(include_kb_tools=True)
    assert [decl.name for decl in declarations] == all_names


def test_registry_rejects_duplicate_and_invalid_definitions() -> None:
    registry = ToolRegistry()

    async def noop_handler(args, _ctx):
        return {"echo": args}

    tool = ToolDefinition(
        name="echo_tool",
        description="Echoes validated input.",
        input_schema={
            "type": "object",
            "additionalProperties": False,
            "required": ["message"],
            "properties": {"message": {"type": "string", "minLength": 1}},
        },
        handler=noop_handler,
    )
    registry.register(tool)

    with pytest.raises(ToolRegistryError) as dup_err:
        registry.register(tool)
    assert dup_err.value.status_code == 400
    assert dup_err.value.code == "DUPLICATE_TOOL"

    with pytest.raises(ToolRegistryError) as bad_name:
        registry.register(
            ToolDefinition(
                name="Bad-Name!",
                description="Invalid",
                input_schema={"type": "object", "properties": {}},
                handler=noop_handler,
            )
        )
    assert bad_name.value.status_code == 400
    assert bad_name.value.code == "INVALID_TOOL_DEFINITION"


@pytest.mark.anyio
async def test_registry_rejects_unknown_tools_and_invalid_arguments() -> None:
    with pytest.raises(ToolRegistryError) as unknown_err:
        await default_tool_registry.execute("run_shell", {"cmd": "ls"})
    assert unknown_err.value.status_code == 404
    assert unknown_err.value.code == "UNKNOWN_TOOL"

    # Missing required parameter
    with pytest.raises(ToolRegistryError) as missing_err:
        await default_tool_registry.execute("summarize_text", {})
    assert missing_err.value.status_code == 400
    assert missing_err.value.code == "INVALID_TOOL_ARGUMENTS"

    # Invalid enum value
    with pytest.raises(ToolRegistryError) as enum_err:
        await default_tool_registry.execute(
            "summarize_text", {"text": "Hello world.", "length": "huge"}
        )
    assert enum_err.value.status_code == 400
    assert enum_err.value.code == "INVALID_TOOL_ARGUMENTS"

    # Disallow extra argument such as model trying to override knowledgeBaseId
    with pytest.raises(ToolRegistryError) as extra_err:
        await default_tool_registry.execute(
            "search_knowledge_base",
            {"query": "leave policy", "knowledgeBaseId": "other-kb"},
            context=ToolExecutionContext(knowledge_base_id="scoped-kb"),
        )
    assert extra_err.value.status_code == 400
    assert extra_err.value.code == "INVALID_TOOL_ARGUMENTS"

    # Disallow boolean where integer is expected
    with pytest.raises(ToolRegistryError) as bool_int_err:
        await default_tool_registry.execute(
            "search_knowledge_base",
            {"query": "leave policy", "topK": True},
            context=ToolExecutionContext(knowledge_base_id="scoped-kb"),
        )
    assert bool_int_err.value.status_code == 400
    assert bool_int_err.value.code == "INVALID_TOOL_ARGUMENTS"

    # Require knowledgeBaseId scope
    with pytest.raises(ToolRegistryError) as scope_err:
        await default_tool_registry.execute("search_knowledge_base", {"query": "policy"})
    assert scope_err.value.status_code == 400
    assert scope_err.value.code == "KNOWLEDGE_BASE_SCOPE_REQUIRED"

    # Invalid fieldTypes value in extract_structured_data
    with pytest.raises(ToolRegistryError) as bad_ft:
        await default_tool_registry.execute(
            "extract_structured_data",
            {
                "text": "Alice has 4 years experience.",
                "fields": ["yearsExperience"],
                "fieldTypes": {"yearsExperience": "date"},
            },
        )
    assert bad_ft.value.status_code == 400
    assert bad_ft.value.code == "INVALID_TOOL_ARGUMENTS"


@pytest.mark.anyio
async def test_builtin_tools_execute_underlying_services_cleanly() -> None:
    captured_calls: list[tuple[str, dict]] = []

    async def mock_summarize(params):
        captured_calls.append(("summarize", params))
        return {
            "summary": "Short summary.",
            "model": "gemini-2.5-flash",
            "originalWordCount": 10,
            "summaryWordCount": 2,
            "reductionPercentage": 80.0,
        }

    async def mock_extract(params):
        captured_calls.append(("extract", params))
        return {"data": {"company": "AgentFlow"}, "fields": ["company"], "model": "gemini-2.5-flash"}

    async def mock_search(kb_id, params):
        captured_calls.append(("search", {"kb_id": kb_id, **params}))
        return {"knowledgeBaseId": kb_id, "query": params["query"], "totalResults": 1, "results": []}

    async def mock_ask(kb_id, params):
        captured_calls.append(("ask", {"kb_id": kb_id, **params}))
        return {
            "knowledgeBaseId": kb_id,
            "answer": "Employees receive 20 days [Source 1].",
            "sources": [],
            "sourceReferences": ["[Source 1]"],
            "retrievedChunks": 1,
            "usedChunks": 1,
            "contextCharacterCount": 40,
            "model": "gemini-2.5-flash",
            "insufficientContext": False,
        }

    registry = create_default_tool_registry(
        summarize_fn=mock_summarize,
        extract_fn=mock_extract,
        kb_search_fn=mock_search,
        kb_ask_fn=mock_ask,
    )

    sum_res = await registry.execute(
        "summarize_text", {"text": "  AgentFlow automates workflows. ", "length": "short"}
    )
    assert sum_res["summary"] == "Short summary."

    ext_res = await registry.execute(
        "extract_structured_data", {"text": "AgentFlow Inc.", "fields": ["company"]}
    )
    assert ext_res["data"] == {"company": "AgentFlow"}

    ctx = ToolExecutionContext(knowledge_base_id="11111111-1111-1111-1111-111111111111")
    search_res = await registry.execute(
        "search_knowledge_base", {"query": "annual leave", "topK": 3}, context=ctx
    )
    assert search_res["knowledgeBaseId"] == "11111111-1111-1111-1111-111111111111"

    ask_res = await registry.execute(
        "ask_knowledge_base", {"question": "What is the annual leave policy?"}, context=ctx
    )
    assert ask_res["sourceReferences"] == ["[Source 1]"]
    assert [c[0] for c in captured_calls] == ["summarize", "extract", "search", "ask"]
