import asyncio
from contextlib import asynccontextmanager
import logging
import sys
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from .ai_core.errors import MultipartPayloadTooLargeError, ServiceError
from .config.env import get_settings, validate_security_settings
from .db.pool import close_db_pool
from .engine.workflow_run_manager import workflow_run_manager
from .routes import (
    agent_teams,
    agents,
    auth,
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

MAX_JSON_BODY_BYTES = 2 * 1024 * 1024  # 2 MB cap for non-multipart API requests
MAX_MULTIPART_BODY_BYTES = 5 * 1024 * 1024 + 256 * 1024  # 5 MB file + bounded multipart framing


class _SecurityHeadersAndBodyLimitMiddleware:
    """Enforces streaming non-multipart body limits (including chunked requests) and security headers."""

    def __init__(self, app: ASGIApp, *, is_production: bool) -> None:
        self.app = app
        self.is_production = is_production

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        path = str(scope.get("path") or "")
        headers_dict: dict[bytes, bytes] = {
            k.lower(): v for k, v in (scope.get("headers") or [])
        }
        content_type = headers_dict.get(b"content-type", b"").decode("latin-1").lower()
        content_length_raw = headers_dict.get(b"content-length")

        async def send_with_security_headers(message: Message) -> None:
            if message.get("type") == "http.response.start":
                raw_headers = list(message.get("headers") or [])
                existing_names = {name.lower() for name, _ in raw_headers}

                def _add_default(name: bytes, value: bytes) -> None:
                    if name.lower() not in existing_names:
                        raw_headers.append((name, value))
                        existing_names.add(name.lower())

                _add_default(b"x-content-type-options", b"nosniff")
                _add_default(b"x-frame-options", b"DENY")
                _add_default(b"referrer-policy", b"strict-origin-when-cross-origin")
                _add_default(
                    b"permissions-policy",
                    b"camera=(), microphone=(), geolocation=()",
                )
                if path.startswith("/api/auth"):
                    raw_headers = [
                        (k, v)
                        for k, v in raw_headers
                        if k.lower() != b"cache-control"
                    ]
                    raw_headers.append((b"cache-control", b"no-store"))
                if self.is_production:
                    _add_default(
                        b"strict-transport-security",
                        b"max-age=31536000; includeSubDomains",
                    )
                message = {**message, "headers": raw_headers}
            await send(message)

        is_multipart = "multipart/form-data" in content_type
        if is_multipart:
            if content_length_raw is not None:
                try:
                    if int(content_length_raw.decode("latin-1")) > MAX_MULTIPART_BODY_BYTES:
                        too_large = JSONResponse(
                            status_code=413,
                            content={
                                "error": "Uploaded file exceeds the 5 MB size limit.",
                                "code": "FILE_TOO_LARGE",
                            },
                        )
                        await too_large(scope, receive, send_with_security_headers)
                        return
                except ValueError:
                    pass

            multipart_bytes_received = 0
            response_started = False

            async def send_multipart(message: Message) -> None:
                nonlocal response_started
                if message.get("type") == "http.response.start":
                    response_started = True
                await send_with_security_headers(message)

            async def bounded_multipart_receive() -> Message:
                nonlocal multipart_bytes_received
                message = await receive()
                if message.get("type") == "http.request":
                    chunk = message.get("body") or b""
                    multipart_bytes_received += len(chunk)
                    if multipart_bytes_received > MAX_MULTIPART_BODY_BYTES:
                        raise MultipartPayloadTooLargeError()
                return message

            try:
                await self.app(scope, bounded_multipart_receive, send_multipart)
            except MultipartPayloadTooLargeError:
                if not response_started:
                    too_large = JSONResponse(
                        status_code=413,
                        content={
                            "error": "Uploaded file exceeds the 5 MB size limit.",
                            "code": "FILE_TOO_LARGE",
                        },
                    )
                    await too_large(scope, receive, send_with_security_headers)
            return

        if content_length_raw is not None:
            try:
                if int(content_length_raw.decode("latin-1")) > MAX_JSON_BODY_BYTES:
                    too_large = JSONResponse(
                        status_code=413,
                        content={
                            "error": "Request payload exceeds the maximum allowed size.",
                            "code": "PAYLOAD_TOO_LARGE",
                        },
                    )
                    await too_large(scope, receive, send_with_security_headers)
                    return
            except ValueError:
                pass

        method = str(scope.get("method") or "GET").upper()
        should_read_body = (
            method in {"POST", "PUT", "PATCH"}
            or b"transfer-encoding" in headers_dict
            or (content_length_raw is not None and content_length_raw != b"0")
        )
        if not should_read_body:
            await self.app(scope, receive, send_with_security_headers)
            return

        chunks: list[bytes] = []
        bytes_received = 0
        while True:
            message = await receive()
            msg_type = message.get("type")
            if msg_type == "http.disconnect":
                return
            if msg_type != "http.request":
                continue
            chunk = message.get("body") or b""
            bytes_received += len(chunk)
            if bytes_received > MAX_JSON_BODY_BYTES:
                too_large = JSONResponse(
                    status_code=413,
                    content={
                        "error": "Request payload exceeds the maximum allowed size.",
                        "code": "PAYLOAD_TOO_LARGE",
                    },
                )
                await too_large(scope, receive, send_with_security_headers)
                return
            chunks.append(chunk)
            if not message.get("more_body", False):
                break

        buffered_body = b"".join(chunks)
        body_sent = False

        async def replay_receive() -> Message:
            nonlocal body_sent
            if not body_sent:
                body_sent = True
                return {"type": "http.request", "body": buffered_body, "more_body": False}
            return await receive()

        await self.app(scope, replay_receive, send_with_security_headers)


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

    if path.startswith("/api/auth"):
        return "INVALID_AUTH_INPUT"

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

    if path.startswith("/api/workflows"):
        if path.endswith("/run") or path.endswith("/runs"):
            if any("inputs" in str(err.get("loc", ())) for err in errors) or any(
                "query" in str(err.get("loc", ())) for err in errors
            ):
                return "INVALID_WORKFLOW_INPUT"
        return "INVALID_WORKFLOW"

    if path.startswith("/api/prompts") or path.startswith("/api/summarize") or path.startswith("/api/extract"):
        return "INVALID_PARAMETERS"

    if path.startswith("/api/executions"):
        return "INVALID_EXECUTION_FILTER"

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
    validate_security_settings(settings)

    docs_url = "/docs" if settings.expose_docs else None
    redoc_url = "/redoc" if settings.expose_docs else None
    openapi_url = "/openapi.json" if settings.expose_docs else None

    app = FastAPI(
        title="AgentFlow Backend",
        version="0.1.0",
        description="Modular AI workflow automation platform backend API.",
        openapi_tags=OPENAPI_TAGS,
        docs_url=docs_url,
        redoc_url=redoc_url,
        openapi_url=openapi_url,
        lifespan=_lifespan,
    )

    app.add_middleware(
        _SecurityHeadersAndBodyLimitMiddleware,
        is_production=settings.is_production,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-CSRF-Token"],
        expose_headers=["Retry-After"],
    )

    if "*" not in settings.allowed_hosts:
        app.add_middleware(
            TrustedHostMiddleware,
            allowed_hosts=list(settings.allowed_hosts),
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
            headers=exc.headers,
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
    app.include_router(auth.router, prefix="/api/auth")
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
