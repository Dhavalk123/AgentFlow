import asyncio
from contextlib import asynccontextmanager
import logging
import sys
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from .ai_core.errors import ServiceError
from .config.env import get_settings
from .db.pool import close_db_pool
from .engine.workflow_run_manager import workflow_run_manager
from .routes import (
    agent_teams,
    agents,
    documents,
    embeddings,
    executions,
    extract,
    health,
    knowledge_bases,
    llm,
    prompts,
    rag,
    retrieval,
    summarize,
    tools,
    workflows,
)
from .schemas import OPENAPI_TAGS

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

logger = logging.getLogger(__name__)


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    await workflow_run_manager.startup()
    try:
        yield
    finally:
        await workflow_run_manager.shutdown()
        await close_db_pool()


def _resolve_validation_error_code(path: str, errors: list[dict[str, object]]) -> str:
    if any(err.get("type") == "json_invalid" for err in errors):
        return "INVALID_JSON"

    first_loc = errors[0].get("loc", ()) if errors else ()
    loc_parts = {str(part) for part in first_loc} if isinstance(first_loc, (list, tuple)) else set()

    if path.startswith("/api/documents/chunk"):
        if "chunkSize" in loc_parts or "overlap" in loc_parts:
            return "INVALID_CHUNK_OPTIONS"
        return "INVALID_CHUNKING_INPUT"

    if path.startswith("/api/retrieval"):
        if "chunkSize" in loc_parts or "overlap" in loc_parts:
            return "INVALID_CHUNK_OPTIONS"
        return "INVALID_RETRIEVAL_INPUT"

    if path.startswith("/api/rag"):
        if "chunkSize" in loc_parts or "overlap" in loc_parts:
            return "INVALID_CHUNK_OPTIONS"
        return "INVALID_RAG_INPUT"

    if path.startswith("/api/knowledge-bases"):
        if "chunkSize" in loc_parts or "overlap" in loc_parts:
            return "INVALID_CHUNK_OPTIONS"
        return "INVALID_KNOWLEDGE_BASE_INPUT"

    if path.startswith("/api/agents"):
        return "INVALID_AGENT_INPUT"

    if path.startswith("/api/agent-teams"):
        return "INVALID_AGENT_TEAM"

    if path.startswith("/api/executions"):
        return "INVALID_EXECUTION_FILTER"

    if path.startswith("/api/workflows"):
        if path.endswith("/run") or path.endswith("/runs"):
            if any("inputs" in str(err.get("loc", ())) for err in errors) or any(
                "query" in str(err.get("loc", ())) for err in errors
            ):
                return "INVALID_WORKFLOW_INPUT"
        return "INVALID_WORKFLOW"

    if path.startswith("/api/prompts") or path.startswith("/api/summarize") or path.startswith("/api/extract"):
        return "INVALID_PARAMETERS"

    return "INVALID_INPUT"


def _format_validation_message(errors: list[dict[str, object]], code: str) -> str:
    if code == "INVALID_JSON":
        return "Invalid JSON payload."

    if not errors:
        return "Invalid request payload."

    first = errors[0]
    loc = first.get("loc", ())
    msg = str(first.get("msg", "Invalid input."))
    if isinstance(loc, (list, tuple)):
        fields = [str(part) for part in loc if part != "body"]
        if fields:
            return f'Invalid value for "{".".join(fields)}": {msg}.'
    return msg


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="AgentFlow Backend",
        version="0.1.0",
        description="Modular AI workflow automation platform backend API.",
        openapi_tags=OPENAPI_TAGS,
        lifespan=_lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.cors_origin],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        errors = list(exc.errors())
        code = _resolve_validation_error_code(request.url.path, errors)
        message = _format_validation_message(errors, code)
        return JSONResponse(
            status_code=400,
            content={"error": message, "code": code},
        )

    @app.exception_handler(ServiceError)
    async def handle_service_error(
        _request: Request, exc: ServiceError
    ) -> JSONResponse:
        content: dict[str, object] = {"error": exc.message, "code": exc.code}
        if exc.partial_execution is not None:
            content["execution"] = exc.partial_execution
        return JSONResponse(
            status_code=exc.status_code,
            content=content,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(
        _request: Request, exc: Exception
    ) -> JSONResponse:
        logger.error("[Server] Unhandled error: %s", type(exc).__name__)
        return JSONResponse(
            status_code=500,
            content={
                "error": "An unexpected server error occurred.",
                "code": "INTERNAL_ERROR",
            },
        )

    app.include_router(health.router, prefix="/api/health")
    app.include_router(llm.router, prefix="/api/llm")
    app.include_router(prompts.router, prefix="/api/prompts")
    app.include_router(summarize.router, prefix="/api/summarize")
    app.include_router(extract.router, prefix="/api/extract")
    app.include_router(documents.router, prefix="/api/documents")
    app.include_router(embeddings.router, prefix="/api/embeddings")
    app.include_router(retrieval.router, prefix="/api/retrieval")
    app.include_router(rag.router, prefix="/api/rag")
    app.include_router(knowledge_bases.router, prefix="/api/knowledge-bases")
    app.include_router(tools.router, prefix="/api/tools")
    app.include_router(agents.router, prefix="/api/agents")
    app.include_router(agent_teams.router, prefix="/api/agent-teams")
    app.include_router(workflows.router, prefix="/api/workflows")
    app.include_router(executions.router, prefix="/api/executions")

    return app


app = create_app()
