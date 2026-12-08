from dataclasses import dataclass
import logging
import math
from typing import Any, Awaitable, Callable, Literal, Sequence
from google import genai
from google.genai import types as genai_types
from ..config.env import get_settings
from .errors import LLMServiceError
from .llm_service import (
    DEFAULT_REQUEST_TIMEOUT_MS,
    build_http_options,
    map_provider_error,
    require_google_api_key,
)

logger = logging.getLogger(__name__)

EMBEDDING_PURPOSES: tuple[str, ...] = ("document", "query")
EmbeddingPurpose = Literal["document", "query"]
GoogleRetrievalTaskType = Literal["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"]

MAX_EMBEDDING_TEXT_LENGTH = 10_000
MAX_EMBEDDING_BATCH_SIZE = 50
EMBEDDING_TIMEOUT_MS = DEFAULT_REQUEST_TIMEOUT_MS

_PURPOSE_TO_TASK_TYPE: dict[EmbeddingPurpose, GoogleRetrievalTaskType] = {
    "document": "RETRIEVAL_DOCUMENT",
    "query": "RETRIEVAL_QUERY",
}


@dataclass(frozen=True)
class EmbeddingResult:
    embedding: list[float]
    model: str
    dimensions: int
    purpose: EmbeddingPurpose


@dataclass(frozen=True)
class BatchEmbeddingResult:
    embeddings: list[list[float]]
    model: str
    dimensions: int
    purpose: EmbeddingPurpose


@dataclass(frozen=True)
class EmbeddingProviderInput:
    model_id: str
    values: list[str]
    task_type: GoogleRetrievalTaskType


EmbedBatchFn = Callable[[EmbeddingProviderInput], Awaitable[list[list[float]]]]


def _get_embedding_model_id() -> str:
    return get_settings().gemini_embedding_model


def _validate_purpose(raw_purpose: Any) -> EmbeddingPurpose:
    if raw_purpose is None:
        return "document"
    if not isinstance(raw_purpose, str) or raw_purpose not in EMBEDDING_PURPOSES:
        raise LLMServiceError(
            f"Invalid embedding purpose. Allowed values: {', '.join(EMBEDDING_PURPOSES)}.",
            400,
            "INVALID_INPUT",
        )
    return raw_purpose  # type: ignore[return-value]


def _validate_single_text(raw_text: Any, label: str = "text") -> str:
    if not isinstance(raw_text, str):
        raise LLMServiceError(
            f'Parameter "{label}" must be a non-empty string.',
            400,
            "INVALID_INPUT",
        )

    trimmed = raw_text.strip()
    if not trimmed:
        raise LLMServiceError(
            f'Parameter "{label}" cannot be empty.',
            400,
            "INVALID_INPUT",
        )

    if len(trimmed) > MAX_EMBEDDING_TEXT_LENGTH:
        raise LLMServiceError(
            f'Parameter "{label}" exceeds maximum length of {MAX_EMBEDDING_TEXT_LENGTH} characters.',
            400,
            "INVALID_INPUT",
        )

    return trimmed


def _validate_text_batch(raw_texts: Any) -> list[str]:
    if not isinstance(raw_texts, (list, tuple)) or len(raw_texts) == 0:
        raise LLMServiceError(
            'Parameter "texts" must be a non-empty array of strings.',
            400,
            "INVALID_INPUT",
        )

    if len(raw_texts) > MAX_EMBEDDING_BATCH_SIZE:
        raise LLMServiceError(
            f"Batch size ({len(raw_texts)}) exceeds maximum allowed size of {MAX_EMBEDDING_BATCH_SIZE}.",
            400,
            "INVALID_INPUT",
        )

    return [
        _validate_single_text(item, f"texts[{idx}]")
        for idx, item in enumerate(raw_texts)
    ]


def _validate_embedding_vectors(
    vectors: Any, expected_count: int
) -> tuple[list[list[float]], int]:
    if not isinstance(vectors, list) or len(vectors) != expected_count:
        actual = len(vectors) if isinstance(vectors, list) else 0
        raise LLMServiceError(
            f"AI provider returned {actual} embedding(s), expected {expected_count}.",
            502,
            "PROVIDER_ERROR",
        )

    expected_dimensions: int | None = None
    validated: list[list[float]] = []

    for vector in vectors:
        if not isinstance(vector, list) or len(vector) == 0:
            raise LLMServiceError(
                "AI provider returned an empty or malformed embedding vector.",
                502,
                "PROVIDER_ERROR",
            )

        if expected_dimensions is None:
            expected_dimensions = len(vector)
        elif len(vector) != expected_dimensions:
            raise LLMServiceError(
                "AI provider returned embeddings with inconsistent dimensions.",
                502,
                "PROVIDER_ERROR",
            )

        has_non_zero = False
        converted: list[float] = []
        for value in vector:
            if (
                not isinstance(value, (int, float))
                or isinstance(value, bool)
                or not math.isfinite(value)
            ):
                raise LLMServiceError(
                    "AI provider returned non-finite embedding values.",
                    502,
                    "PROVIDER_ERROR",
                )
            float_val = float(value)
            if float_val != 0.0:
                has_non_zero = True
            converted.append(float_val)

        if not has_non_zero:
            raise LLMServiceError(
                "AI provider returned a zero-magnitude embedding vector.",
                502,
                "PROVIDER_ERROR",
            )

        validated.append(converted)

    return validated, expected_dimensions or 0


async def _default_embed_batch(provider_input: EmbeddingProviderInput) -> list[list[float]]:
    api_key = require_google_api_key()
    client = genai.Client(
        api_key=api_key,
        http_options=build_http_options(EMBEDDING_TIMEOUT_MS),
    )

    try:
        contents: str | list[str] = (
            provider_input.values[0]
            if len(provider_input.values) == 1
            else provider_input.values
        )
        response = await client.aio.models.embed_content(
            model=provider_input.model_id,
            contents=contents,
            config=genai_types.EmbedContentConfig(
                task_type=provider_input.task_type
            ),
        )

        embeddings = response.embeddings or []
        return [list(item.values or []) for item in embeddings]
    finally:
        if hasattr(client.aio, "aclose"):
            try:
                await client.aio.aclose()
            except Exception:
                pass


async def _execute_embedding_request(
    validated_texts: list[str],
    purpose: Any,
    embed_batch_fn: EmbedBatchFn | None,
) -> BatchEmbeddingResult:
    resolved_purpose = _validate_purpose(purpose)
    model_id = _get_embedding_model_id()
    task_type = _PURPOSE_TO_TASK_TYPE[resolved_purpose]
    runner = embed_batch_fn or _default_embed_batch

    try:
        raw_vectors = await runner(
            EmbeddingProviderInput(
                model_id=model_id,
                values=validated_texts,
                task_type=task_type,
            )
        )
        embeddings, dimensions = _validate_embedding_vectors(
            raw_vectors, len(validated_texts)
        )
        return BatchEmbeddingResult(
            embeddings=embeddings,
            model=model_id,
            dimensions=dimensions,
            purpose=resolved_purpose,
        )
    except Exception as exc:
        mapped = map_provider_error(exc)
        logger.error("[EmbeddingService] %s (%s)", mapped.code, mapped.status_code)
        raise mapped from exc


async def generate_embedding(
    text: str,
    purpose: EmbeddingPurpose | None = None,
    embed_batch_fn: EmbedBatchFn | None = None,
) -> EmbeddingResult:
    """Generates a single embedding vector using Google Gemini."""
    validated_text = _validate_single_text(text, "text")
    result = await _execute_embedding_request([validated_text], purpose, embed_batch_fn)
    return EmbeddingResult(
        embedding=result.embeddings[0],
        model=result.model,
        dimensions=result.dimensions,
        purpose=result.purpose,
    )


async def generate_embeddings(
    texts: Sequence[str],
    purpose: EmbeddingPurpose | None = None,
    embed_batch_fn: EmbedBatchFn | None = None,
) -> BatchEmbeddingResult:
    """Generates one embedding vector per text in exact input order."""
    validated_texts = _validate_text_batch(list(texts) if isinstance(texts, tuple) else texts)
    return await _execute_embedding_request(validated_texts, purpose, embed_batch_fn)

