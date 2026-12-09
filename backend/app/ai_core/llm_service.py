from dataclasses import dataclass
import logging
from typing import Any
from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
import httpx
from ..config.env import get_settings
from .errors import LLMServiceError

logger = logging.getLogger(__name__)

MAX_PROMPT_LENGTH = 10_000
MAX_SYSTEM_INSTRUCTION_LENGTH = 4_000
DEFAULT_REQUEST_TIMEOUT_MS = 30_000
DEFAULT_RETRY_ATTEMPTS = 2
DEFAULT_RETRY_INITIAL_DELAY = 0.5
DEFAULT_RETRY_MAX_DELAY = 4.0
RETRYABLE_STATUS_CODES: tuple[int, ...] = (429, 503)


@dataclass(frozen=True)
class LLMResponse:
    text: str
    model: str


def get_google_api_key() -> str:
    """Returns the configured Google Generative AI API key (trimmed)."""
    return get_settings().google_generative_ai_api_key


def require_google_api_key() -> str:
    """Returns the configured Google API key or raises MISSING_API_KEY."""
    api_key = get_google_api_key()
    if not api_key:
        raise LLMServiceError(
            "Google Generative AI API key is not configured.",
            500,
            "MISSING_API_KEY",
        )
    return api_key


def _validate_inputs(
    prompt: Any, system_instruction: Any = None
) -> tuple[str, str | None]:
    if not isinstance(prompt, str):
        raise LLMServiceError(
            "Prompt must be a non-empty string.",
            400,
            "INVALID_INPUT",
        )

    trimmed_prompt = prompt.strip()
    if not trimmed_prompt:
        raise LLMServiceError(
            "Prompt cannot be empty.",
            400,
            "INVALID_INPUT",
        )

    if len(trimmed_prompt) > MAX_PROMPT_LENGTH:
        raise LLMServiceError(
            f"Prompt exceeds maximum length of {MAX_PROMPT_LENGTH} characters.",
            400,
            "INVALID_INPUT",
        )

    if system_instruction is None:
        return trimmed_prompt, None

    if not isinstance(system_instruction, str):
        raise LLMServiceError(
            "System instruction must be a string.",
            400,
            "INVALID_INPUT",
        )

    trimmed_system = system_instruction.strip()
    if len(trimmed_system) > MAX_SYSTEM_INSTRUCTION_LENGTH:
        raise LLMServiceError(
            f"System instruction exceeds maximum length of {MAX_SYSTEM_INSTRUCTION_LENGTH} characters.",
            400,
            "INVALID_INPUT",
        )

    return trimmed_prompt, (trimmed_system or None)


def build_http_options(
    timeout_ms: int = DEFAULT_REQUEST_TIMEOUT_MS,
) -> genai_types.HttpOptions:
    """Builds timeout and bounded retry options using google-genai's native retry layer."""
    return genai_types.HttpOptions(
        timeout=timeout_ms,
        retry_options=genai_types.HttpRetryOptions(
            attempts=DEFAULT_RETRY_ATTEMPTS,
            initial_delay=DEFAULT_RETRY_INITIAL_DELAY,
            max_delay=DEFAULT_RETRY_MAX_DELAY,
            exp_base=2.0,
            jitter=0.5,
            http_status_codes=list(RETRYABLE_STATUS_CODES),
        ),
    )


def map_provider_error(error: Exception) -> LLMServiceError:
    """Maps Google GenAI SDK, timeout, or network exceptions into safe LLMServiceError instances."""
    if isinstance(error, LLMServiceError):
        return error

    if isinstance(error, (TimeoutError, httpx.TimeoutException)):
        return LLMServiceError(
            "AI provider request timed out. Please try again later.",
            504,
            "PROVIDER_TIMEOUT",
        )

    if isinstance(error, genai_errors.APIError):
        status = getattr(error, "code", None)

        if status == 429:
            return LLMServiceError(
                "AI provider rate limit exceeded. Please try again later.",
                429,
                "RATE_LIMIT",
            )
        if status == 503:
            return LLMServiceError(
                "AI provider is temporarily unavailable. Please try again later.",
                503,
                "PROVIDER_UNAVAILABLE",
            )
        if status == 504:
            return LLMServiceError(
                "AI provider request timed out. Please try again later.",
                504,
                "PROVIDER_TIMEOUT",
            )
        if status in (401, 403):
            return LLMServiceError(
                "AI provider authentication failed. Check server API key configuration.",
                502,
                "PROVIDER_AUTH_ERROR",
            )
        if status in (400, 404):
            return LLMServiceError(
                "AI provider rejected the request. Check the configured model name or input.",
                502,
                "PROVIDER_ERROR",
            )
        return LLMServiceError(
            "AI provider returned an unexpected error.",
            502,
            "PROVIDER_ERROR",
        )

    message = str(error).lower()
    if "timed out" in message or "timeout" in message:
        return LLMServiceError(
            "AI provider request timed out. Please try again later.",
            504,
            "PROVIDER_TIMEOUT",
        )

    if (
        "rate limit" in message
        or "quota" in message
        or "resource_exhausted" in message
        or "429" in message
    ):
        return LLMServiceError(
            "AI provider rate limit exceeded. Please try again later.",
            429,
            "RATE_LIMIT",
        )

    if "503" in message or "unavailable" in message or "overloaded" in message:
        return LLMServiceError(
            "AI provider is temporarily unavailable. Please try again later.",
            503,
            "PROVIDER_UNAVAILABLE",
        )

    if "api key" in message or "unauthorized" in message or "permission" in message:
        return LLMServiceError(
            "AI provider authentication failed. Check server API key configuration.",
            502,
            "PROVIDER_AUTH_ERROR",
        )

    return LLMServiceError(
        "Failed to generate AI response.",
        502,
        "PROVIDER_ERROR",
    )


async def generate_ai_response(
    prompt: str,
    system_instruction: str | None = None,
    *,
    response_mime_type: str | None = None,
    response_json_schema: dict[str, Any] | None = None,
) -> LLMResponse:
    """Generates text using Google Gemini via the official google-genai Python SDK."""
    trimmed_prompt, trimmed_system = _validate_inputs(prompt, system_instruction)
    api_key = require_google_api_key()
    model_name = get_settings().gemini_model

    client = genai.Client(
        api_key=api_key,
        http_options=build_http_options(DEFAULT_REQUEST_TIMEOUT_MS),
    )

    try:
        config_kwargs: dict[str, Any] = {}
        if trimmed_system:
            config_kwargs["system_instruction"] = trimmed_system
        if response_mime_type:
            config_kwargs["response_mime_type"] = response_mime_type
        if response_json_schema is not None:
            config_kwargs["response_json_schema"] = response_json_schema
        config = genai_types.GenerateContentConfig(**config_kwargs) if config_kwargs else None
        response = await client.aio.models.generate_content(
            model=model_name,
            contents=trimmed_prompt,
            config=config,
        )

        try:
            raw_text = response.text
        except ValueError as exc:
            raise LLMServiceError(
                "AI provider returned a blocked or unreadable response.",
                502,
                "PROVIDER_ERROR",
            ) from exc

        text = (raw_text or "").strip()
        if not text:
            raise LLMServiceError(
                "AI provider returned an empty or blocked response.",
                502,
                "PROVIDER_ERROR",
            )

        return LLMResponse(text=text, model=model_name)
    except Exception as exc:
        mapped = map_provider_error(exc)
        # Log only safe error code and status; never log raw exceptions or credentials.
        logger.error("[LLMService] %s (%s)", mapped.code, mapped.status_code)
        raise mapped from exc
    finally:
        if hasattr(client.aio, "aclose"):
            try:
                await client.aio.aclose()
            except Exception:
                pass

