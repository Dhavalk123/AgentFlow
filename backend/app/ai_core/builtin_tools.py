import inspect
from typing import Any, Awaitable, Callable
from .extractor_service import MAX_FIELD_NAME_LENGTH, MAX_FIELDS_COUNT, extract_data
from .knowledge_base_service import ask_knowledge_base, search_knowledge_base
from .prompt_service import MAX_PROMPT_LENGTH
from .prompts.types import EXTRACTION_FIELD_TYPES, SUMMARY_FORMATS, SUMMARY_LENGTHS, TONE_OPTIONS
from .summarizer_service import summarize_text
from .tool_registry import ToolDefinition, ToolExecutionContext, ToolRegistry

SummarizeFn = Callable[[dict[str, Any]], Awaitable[dict[str, Any]]]
ExtractFn = Callable[[dict[str, Any]], Awaitable[dict[str, Any]]]
KbSearchFn = Callable[[str, dict[str, Any]], Awaitable[dict[str, Any]]]
KbAskFn = Callable[[str, dict[str, Any]], Awaitable[dict[str, Any]]]

MAX_TOOL_TOP_K = 20


def create_default_tool_registry(
    *,
    summarize_fn: SummarizeFn | None = None,
    extract_fn: ExtractFn | None = None,
    kb_search_fn: KbSearchFn | None = None,
    kb_ask_fn: KbAskFn | None = None,
) -> ToolRegistry:
    """Creates a ToolRegistry pre-populated with AgentFlow's built-in AI capabilities."""
    registry = ToolRegistry()

    run_summarize = summarize_fn or summarize_text
    run_extract = extract_fn or extract_data
    run_kb_search = kb_search_fn or search_knowledge_base
    run_kb_ask = kb_ask_fn or ask_knowledge_base

    async def handle_summarize(
        args: dict[str, Any], _ctx: ToolExecutionContext
    ) -> dict[str, Any]:
        return await run_summarize(args)

    async def handle_extract(
        args: dict[str, Any], _ctx: ToolExecutionContext
    ) -> dict[str, Any]:
        return await run_extract(args)

    async def handle_kb_search(
        args: dict[str, Any], ctx: ToolExecutionContext
    ) -> dict[str, Any]:
        assert ctx.knowledge_base_id is not None
        if "user_id" in inspect.signature(run_kb_search).parameters:
            return await run_kb_search(ctx.knowledge_base_id, args, user_id=ctx.user_id)
        return await run_kb_search(ctx.knowledge_base_id, args)

    async def handle_kb_ask(
        args: dict[str, Any], ctx: ToolExecutionContext
    ) -> dict[str, Any]:
        assert ctx.knowledge_base_id is not None
        if "user_id" in inspect.signature(run_kb_ask).parameters:
            return await run_kb_ask(ctx.knowledge_base_id, args, user_id=ctx.user_id)
        return await run_kb_ask(ctx.knowledge_base_id, args)

    registry.register(
        ToolDefinition(
            name="summarize_text",
            description=(
                "Summarizes a supplied block of text with configurable length, tone, and output format."
            ),
            input_schema={
                "type": "object",
                "additionalProperties": False,
                "required": ["text"],
                "properties": {
                    "text": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": MAX_PROMPT_LENGTH,
                        "description": "Source text to summarize.",
                    },
                    "length": {
                        "type": "string",
                        "enum": list(SUMMARY_LENGTHS),
                        "description": "Target summary length (short, medium, or long).",
                    },
                    "tone": {
                        "type": "string",
                        "enum": list(TONE_OPTIONS),
                        "description": "Writing tone (neutral, professional, casual, or concise).",
                    },
                    "format": {
                        "type": "string",
                        "enum": list(SUMMARY_FORMATS),
                        "description": "Summary output format (paragraph or bullets).",
                    },
                },
            },
            handler=handle_summarize,
            requires_knowledge_base=False,
        )
    )

    registry.register(
        ToolDefinition(
            name="extract_structured_data",
            description=(
                "Extracts named structured fields as JSON from a supplied block of text."
            ),
            input_schema={
                "type": "object",
                "additionalProperties": False,
                "required": ["text", "fields"],
                "properties": {
                    "text": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": MAX_PROMPT_LENGTH,
                        "description": "Source text from which to extract structured fields.",
                    },
                    "fields": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": MAX_FIELDS_COUNT,
                        "items": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": MAX_FIELD_NAME_LENGTH,
                        },
                        "description": "List of field names to extract from the text.",
                    },
                    "fieldTypes": {
                        "type": "object",
                        "maxProperties": MAX_FIELDS_COUNT,
                        "additionalProperties": {
                            "type": "string",
                            "enum": list(EXTRACTION_FIELD_TYPES),
                        },
                        "description": "Optional mapping from field name to expected JSON type (string, number, or boolean).",
                    },
                    "tone": {
                        "type": "string",
                        "enum": list(TONE_OPTIONS),
                        "description": "Optional tone hint for extraction output.",
                    },
                },
            },
            handler=handle_extract,
            requires_knowledge_base=False,
        )
    )

    registry.register(
        ToolDefinition(
            name="search_knowledge_base",
            description=(
                "Performs semantic vector search in the active scoped knowledge base and returns matching document chunks with similarity scores and filenames."
            ),
            input_schema={
                "type": "object",
                "additionalProperties": False,
                "required": ["query"],
                "properties": {
                    "query": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": MAX_PROMPT_LENGTH,
                        "description": "Semantic search query.",
                    },
                    "topK": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": MAX_TOOL_TOP_K,
                        "description": "Maximum number of chunks to retrieve (1 to 20, default 5).",
                    },
                    "minScore": {
                        "type": "number",
                        "minimum": -1.0,
                        "maximum": 1.0,
                        "description": "Optional minimum cosine similarity score threshold in [-1, 1].",
                    },
                },
            },
            handler=handle_kb_search,
            requires_knowledge_base=True,
        )
    )

    registry.register(
        ToolDefinition(
            name="ask_knowledge_base",
            description=(
                "Answers a question grounded in the active scoped knowledge base using RAG and returns cited document sources."
            ),
            input_schema={
                "type": "object",
                "additionalProperties": False,
                "required": ["question"],
                "properties": {
                    "question": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": MAX_PROMPT_LENGTH,
                        "description": "Question to answer from the knowledge base.",
                    },
                    "topK": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": MAX_TOOL_TOP_K,
                        "description": "Maximum number of chunks to consider (1 to 20, default 5).",
                    },
                    "minScore": {
                        "type": "number",
                        "minimum": -1.0,
                        "maximum": 1.0,
                        "description": "Optional minimum cosine similarity score threshold in [-1, 1].",
                    },
                    "tone": {
                        "type": "string",
                        "enum": list(TONE_OPTIONS),
                        "description": "Optional response tone.",
                    },
                },
            },
            handler=handle_kb_ask,
            requires_knowledge_base=True,
        )
    )

    return registry


default_tool_registry = create_default_tool_registry()
