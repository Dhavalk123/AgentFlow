"""Shared domain error classes for AgentFlow AI core services."""

from typing import Any


class ServiceError(Exception):
    """Base error raised by core services with an HTTP-compatible status and code."""

    def __init__(
        self,
        message: str,
        status_code: int,
        code: str,
        partial_execution: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.partial_execution = partial_execution
        self.headers = headers


class AuthServiceError(ServiceError):
    """Error raised for authentication, session, token, or CSRF validation failures."""


class RateLimitServiceError(ServiceError):
    """Error raised when per-process request rate limits are exceeded."""


class LLMServiceError(ServiceError):
    """Error raised for invalid LLM/embedding input, missing keys, or provider failures."""


class PromptServiceError(ServiceError):
    """Error raised for unknown prompt templates, invalid parameters, or length violations."""


class ExtractorServiceError(ServiceError):
    """Upstream output error raised when model JSON output is malformed or invalid."""

    def __init__(
        self,
        message: str,
        status_code: int = 502,
        code: str = "INVALID_AI_OUTPUT",
    ) -> None:
        super().__init__(message, status_code, code)


class ChunkingServiceError(ServiceError):
    """Error raised when chunking input, options, or limits are invalid."""


class DocumentServiceError(ServiceError):
    """Error raised during file upload validation, extraction, or size checks."""


class MultipartPayloadTooLargeError(DocumentServiceError):
    """Raised when a streaming multipart payload exceeds MAX_MULTIPART_BODY_BYTES."""

    def __init__(self, message: str = "Uploaded file exceeds the 5 MB size limit.") -> None:
        super().__init__(message, 413, "FILE_TOO_LARGE")


class VectorServiceError(ServiceError):
    """Error raised for invalid vector shapes, non-finite values, or rank options."""


class RetrievalServiceError(ServiceError):
    """Error raised for retrieval input, chunk-count limits, or vector mismatches."""


class RagServiceError(ServiceError):
    """Error raised for RAG input validation, context budget, or invalid citations."""


class DatabaseServiceError(ServiceError):
    """Error raised when DATABASE_URL is missing or a PostgreSQL operation fails."""


class KnowledgeBaseServiceError(ServiceError):
    """Error raised for knowledge base validation or missing KB/document resources."""


class ToolRegistryError(ServiceError):
    """Error raised for tool registration, discovery, scoping, or argument validation."""


class AgentServiceError(ServiceError):
    """Error raised for invalid agent inputs, unsafe tool calls, or execution failures."""


class AgentTeamServiceError(ServiceError):
    """Error raised for invalid agent team definitions, limits, or orchestration errors."""


class WorkflowServiceError(ServiceError):
    """Error raised for invalid workflow definitions, references, conditions, or execution."""


class ExecutionHistoryServiceError(ServiceError):
    """Error raised for invalid execution history filters, IDs, or missing records."""

