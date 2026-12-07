import json
import math
import re
from typing import Any, Awaitable, Callable, Sequence
from .errors import ExtractorServiceError, PromptServiceError
from .llm_service import LLMResponse, generate_ai_response
from .prompt_service import render_prompt

MAX_FIELDS_COUNT = 25
MAX_FIELD_NAME_LENGTH = 64
UNSAFE_FIELD_NAMES = frozenset({"__proto__", "constructor", "prototype"})
ALLOWED_PARAM_KEYS = frozenset({"text", "fields", "tone"})
_SINGLE_MARKDOWN_JSON_BLOCK = re.compile(
    r"^```(?:json|JSON)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```$"
)

LLMGeneratorFn = Callable[[str, str | None], Awaitable[LLMResponse]]
ExtractedPrimitive = str | int | float | bool | None
ExtractedValue = ExtractedPrimitive | list[ExtractedPrimitive]


def _is_primitive_value(value: Any) -> bool:
    if value is None or isinstance(value, (str, bool)):
        return True
    if isinstance(value, (int, float)):
        return math.isfinite(value)
    return False


def _is_valid_extracted_value(value: Any) -> bool:
    if _is_primitive_value(value):
        return True
    if isinstance(value, list):
        return all(_is_primitive_value(item) for item in value)
    return False


def _validate_field_names(raw_fields: Any) -> list[str]:
    if not isinstance(raw_fields, list) or len(raw_fields) == 0:
        raise PromptServiceError(
            'Parameter "fields" must be a non-empty array of field names.',
            400,
            "INVALID_PARAMETERS",
        )

    if len(raw_fields) > MAX_FIELDS_COUNT:
        raise PromptServiceError(
            f'Parameter "fields" cannot contain more than {MAX_FIELDS_COUNT} field names.',
            400,
            "INVALID_PARAMETERS",
        )

    seen: set[str] = set()
    normalized: list[str] = []

    for item in raw_fields:
        if not isinstance(item, str):
            raise PromptServiceError(
                'Every item in "fields" must be a non-empty string.',
                400,
                "INVALID_PARAMETERS",
            )

        trimmed = item.strip()
        if not trimmed:
            raise PromptServiceError(
                "Field names cannot be empty.",
                400,
                "INVALID_PARAMETERS",
            )

        if len(trimmed) > MAX_FIELD_NAME_LENGTH:
            raise PromptServiceError(
                f'Field name "{trimmed[:20]}..." exceeds maximum length of {MAX_FIELD_NAME_LENGTH} characters.',
                400,
                "INVALID_PARAMETERS",
            )

        if re.search(r"[\x00-\x1f\x7f]", trimmed):
            raise PromptServiceError(
                f'Field name "{trimmed}" contains invalid control characters.',
                400,
                "INVALID_PARAMETERS",
            )

        if trimmed in UNSAFE_FIELD_NAMES:
            raise PromptServiceError(
                f'Unsafe field name "{trimmed}" is not allowed.',
                400,
                "INVALID_PARAMETERS",
            )

        if trimmed in seen:
            raise PromptServiceError(
                f'Duplicate field name "{trimmed}" is not allowed.',
                400,
                "INVALID_PARAMETERS",
            )

        seen.add(trimmed)
        normalized.append(trimmed)

    return normalized


def _validate_extraction_input(raw_params: Any) -> dict[str, Any]:
    if not isinstance(raw_params, dict):
        raise PromptServiceError(
            "Extraction parameters must be a JSON object.",
            400,
            "INVALID_PARAMETERS",
        )

    unknown_keys = [key for key in raw_params if key not in ALLOWED_PARAM_KEYS]
    if unknown_keys:
        raise PromptServiceError(
            f'Unsupported parameter(s): {", ".join(unknown_keys)}.',
            400,
            "INVALID_PARAMETERS",
        )

    normalized_fields = _validate_field_names(raw_params.get("fields"))

    validated: dict[str, Any] = {
        "text": raw_params.get("text"),
        "fields": normalized_fields,
    }
    if "tone" in raw_params and raw_params["tone"] is not None:
        validated["tone"] = raw_params["tone"]
    return validated


def parse_extraction_json(raw_text: str) -> dict[str, Any]:
    """Parses plain JSON or a single complete Markdown JSON code block safely."""
    trimmed = raw_text.strip()
    if not trimmed:
        raise ExtractorServiceError("AI provider returned an empty response.")

    json_candidate = trimmed
    match = _SINGLE_MARKDOWN_JSON_BLOCK.match(trimmed)
    if match:
        inner = match.group(1)
        if "```" in inner:
            raise ExtractorServiceError(
                "AI output contained multiple or malformed code blocks."
            )
        json_candidate = inner.strip()

    try:
        parsed = json.loads(json_candidate)
    except json.JSONDecodeError as exc:
        raise ExtractorServiceError("AI output was not valid JSON.") from exc

    if not isinstance(parsed, dict):
        raise ExtractorServiceError("AI output must be a JSON object.")

    return parsed


def validate_extracted_output(
    parsed: dict[str, Any], requested_fields: Sequence[str]
) -> dict[str, ExtractedValue]:
    """Validates exact requested keys and primitive / primitive-array value types."""
    requested_set = set(requested_fields)
    actual_keys = list(parsed.keys())

    unexpected = [
        key for key in actual_keys if key in UNSAFE_FIELD_NAMES or key not in requested_set
    ]
    if unexpected:
        raise ExtractorServiceError(
            f'AI output contained unexpected field(s): {", ".join(unexpected)}.'
        )

    missing = [field for field in requested_fields if field not in parsed]
    if missing:
        raise ExtractorServiceError(
            f'AI output is missing requested field(s): {", ".join(missing)}.'
        )

    validated_data: dict[str, ExtractedValue] = {}
    for field in requested_fields:
        value = parsed[field]
        if not _is_valid_extracted_value(value):
            raise ExtractorServiceError(
                f'AI output field "{field}" has an unsupported value type. Only primitives and primitive arrays are supported.'
            )
        validated_data[field] = value

    return validated_data


async def extract_data(
    params: dict[str, Any],
    generate_fn: LLMGeneratorFn | None = None,
) -> dict[str, Any]:
    """Extracts requested fields as JSON using the extraction template and LLM service."""
    validated = _validate_extraction_input(params)
    rendered = render_prompt("extraction", {**validated, "format": "json"})

    generator = generate_fn or generate_ai_response
    llm_response = await generator(rendered.prompt, rendered.system_instruction)

    parsed_object = parse_extraction_json(llm_response.text)
    data = validate_extracted_output(parsed_object, validated["fields"])

    missing_fields = [field for field in validated["fields"] if data[field] is None]
    extracted_fields = len(validated["fields"]) - len(missing_fields)

    return {
        "data": data,
        "model": llm_response.model,
        "requestedFields": validated["fields"],
        "extractedFields": extracted_fields,
        "missingFields": missing_fields,
    }

