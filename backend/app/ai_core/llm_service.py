from dataclasses import dataclass
import logging
from typing import Any
from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
from ..config.env import get_settings
from .errors import LLMServiceError

logger = logging.getLogger(__name__)

MAX_PROMPT_LENGTH = 10_000
MAX_SYSTEM_INSTRUCTION_LENGTH = 4_000
DEFAULT_REQUEST_TIMEOUT_MS = 30_000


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


def map_provider_error(error: Exception) -> LLMServiceError:
    """Maps Google GenAI SDK or network exceptions into safe LLMServiceError instances."""
    if isinstance(error, LLMServiceError):
        return error

    if isinstance(error, genai_errors.APIError):
        status = getattr(error, "code", None)

        if status == 429:
            return LLMServiceError(
                "AI provider rate limit exceeded. Please try again later.",
                429,
                "RATE_LIMIT",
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
) -> LLMResponse:
    """Generates text using Google Gemini via the official google-genai Python SDK."""
    trimmed_prompt, trimmed_system = _validate_inputs(prompt, system_instruction)
    api_key = require_google_api_key()
    model_name = get_settings().gemini_model

    client = genai.Client(
        api_key=api_key,
        http_options=genai_types.HttpOptions(timeout=DEFAULT_REQUEST_TIMEOUT_MS),
    )

    try:
        config = (
            genai_types.GenerateContentConfig(system_instruction=trimmed_system)
            if trimmed_system
            else None
        )
        response = await client.aio.models.generate_content(
            model=model_name,
            contents=trimmed_prompt,
            config=config,
        )

        text = (response.text or "").strip()
        if not text:
            raise LLMServiceError(
                "AI provider returned an empty response.",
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

