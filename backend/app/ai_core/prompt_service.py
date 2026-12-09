from typing import Any
from .errors import PromptServiceError
from .prompts.extraction import extraction_prompt
from .prompts.general import general_prompt
from .prompts.rag import rag_prompt
from .prompts.summarization import summarization_prompt
from .prompts.types import PromptTemplate, RenderedPrompt, TemplateParameterSpec

MAX_PROMPT_LENGTH = 10_000
MAX_SYSTEM_INSTRUCTION_LENGTH = 4_000

PROMPT_TEMPLATES: dict[str, PromptTemplate] = {
    "summarization": summarization_prompt,
    "extraction": extraction_prompt,
    "general": general_prompt,
    "rag": rag_prompt,
}


def _validate_parameter_value(spec: TemplateParameterSpec, value: Any) -> None:
    if value is None:
        if spec.required:
            raise PromptServiceError(
                f'Missing required parameter "{spec.name}".',
                400,
                "INVALID_PARAMETERS",
            )
        return

    if spec.type == "string":
        if not isinstance(value, str):
            raise PromptServiceError(
                f'Parameter "{spec.name}" must be a string.',
                400,
                "INVALID_PARAMETERS",
            )
        if spec.required and not value.strip():
            raise PromptServiceError(
                f'Parameter "{spec.name}" cannot be empty.',
                400,
                "INVALID_PARAMETERS",
            )
        return

    if spec.type == "string[]":
        if not isinstance(value, list):
            raise PromptServiceError(
                f'Parameter "{spec.name}" must be an array of strings.',
                400,
                "INVALID_PARAMETERS",
            )
        if spec.required and len(value) == 0:
            raise PromptServiceError(
                f'Parameter "{spec.name}" must contain at least one item.',
                400,
                "INVALID_PARAMETERS",
            )
        if any(not isinstance(item, str) or not item.strip() for item in value):
            raise PromptServiceError(
                f'Every item in "{spec.name}" must be a non-empty string.',
                400,
                "INVALID_PARAMETERS",
            )
        return

    if spec.type == "enum":
        allowed = spec.allowed_values or ()
        if not isinstance(value, str) or value not in allowed:
            raise PromptServiceError(
                f'Invalid value for "{spec.name}". Allowed values: {", ".join(allowed)}.',
                400,
                "INVALID_PARAMETERS",
            )
        return

    if spec.type == "object":
        if not isinstance(value, dict):
            raise PromptServiceError(
                f'Parameter "{spec.name}" must be a JSON object.',
                400,
                "INVALID_PARAMETERS",
            )


def _validate_parameters_for_template(
    template: PromptTemplate, raw_params: Any
) -> dict[str, Any]:
    if not isinstance(raw_params, dict):
        raise PromptServiceError(
            'Template "params" must be a JSON object.',
            400,
            "INVALID_PARAMETERS",
        )

    allowed_keys = {spec.name for spec in template.parameters}
    unknown_keys = [key for key in raw_params if key not in allowed_keys]
    if unknown_keys:
        raise PromptServiceError(
            f'Unsupported parameter(s) for template "{template.id}": {", ".join(unknown_keys)}.',
            400,
            "INVALID_PARAMETERS",
        )

    for spec in template.parameters:
        _validate_parameter_value(spec, raw_params.get(spec.name))

    return raw_params


def _validate_rendered_lengths(rendered: RenderedPrompt) -> None:
    prompt_len = len(rendered.prompt.strip())
    if prompt_len == 0:
        raise PromptServiceError(
            "Rendered prompt cannot be empty.",
            400,
            "INVALID_PARAMETERS",
        )
    if prompt_len > MAX_PROMPT_LENGTH:
        raise PromptServiceError(
            f"Rendered prompt exceeds maximum length of {MAX_PROMPT_LENGTH} characters.",
            400,
            "PROMPT_TOO_LONG",
        )
    if (
        rendered.system_instruction is not None
        and len(rendered.system_instruction.strip()) > MAX_SYSTEM_INSTRUCTION_LENGTH
    ):
        raise PromptServiceError(
            f"Rendered system instruction exceeds maximum length of {MAX_SYSTEM_INSTRUCTION_LENGTH} characters.",
            400,
            "PROMPT_TOO_LONG",
        )


def list_prompt_templates() -> list[dict[str, Any]]:
    """Returns metadata dictionaries for all registered prompt templates."""
    return [template.to_dict() for template in PROMPT_TEMPLATES.values()]


def get_prompt_template(template_id: str) -> PromptTemplate:
    """Looks up a template by ID or raises PromptServiceError(404)."""
    normalized = template_id.strip() if isinstance(template_id, str) else ""
    if not normalized or normalized not in PROMPT_TEMPLATES:
        available = ", ".join(PROMPT_TEMPLATES.keys())
        raise PromptServiceError(
            f'Template "{normalized or template_id}" not found. Available templates: {available}.',
            404,
            "TEMPLATE_NOT_FOUND",
        )
    return PROMPT_TEMPLATES[normalized]


def render_prompt(template_id: str, params: Any) -> RenderedPrompt:
    """Validates parameters, renders a prompt template, and enforces LLM length limits."""
    template = get_prompt_template(template_id)
    validated = _validate_parameters_for_template(template, params)
    rendered = template.render(validated)
    _validate_rendered_lengths(rendered)
    return rendered

