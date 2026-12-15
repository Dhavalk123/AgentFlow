from dataclasses import dataclass
import math
import re
from typing import Any, Awaitable, Callable, Sequence
from google.genai import types as genai_types
from .errors import ToolRegistryError

_TOOL_NAME_RE = re.compile(r"^[a-z][a-z0-9_]{1,63}$")


@dataclass(frozen=True)
class ToolExecutionContext:
    """Runtime scoping context passed to validated tool handlers."""

    knowledge_base_id: str | None = None
    user_id: str | None = None


ToolHandler = Callable[[dict[str, Any], ToolExecutionContext], Awaitable[dict[str, Any]]]


@dataclass(frozen=True)
class ToolDefinition:
    """Declarative specification and async handler for a registered agent tool."""

    name: str
    description: str
    input_schema: dict[str, Any]
    handler: ToolHandler
    requires_knowledge_base: bool = False

    def to_public_spec(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "inputSchema": self.input_schema,
            "requiresKnowledgeBase": self.requires_knowledge_base,
        }

    def to_gemini_declaration(self) -> genai_types.FunctionDeclaration:
        return genai_types.FunctionDeclaration(
            name=self.name,
            description=self.description,
            parameters_json_schema=self.input_schema,
        )


def _is_strict_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _is_finite_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def _validate_property_value(
    field_name: str, value: Any, prop_schema: dict[str, Any]
) -> Any:
    expected_type = prop_schema.get("type")

    if expected_type == "string":
        if not isinstance(value, str):
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be a string.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        trimmed = value.strip()
        min_len = prop_schema.get("minLength")
        if min_len is not None and len(trimmed) < min_len:
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be at least {min_len} character(s).',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        max_len = prop_schema.get("maxLength")
        if max_len is not None and len(trimmed) > max_len:
            raise ToolRegistryError(
                f'Tool argument "{field_name}" exceeds maximum length of {max_len} characters.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        enum_vals = prop_schema.get("enum")
        if enum_vals is not None and trimmed not in enum_vals:
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be one of: {", ".join(map(str, enum_vals))}.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        return trimmed

    if expected_type == "integer":
        if not _is_strict_int(value):
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be an integer.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        minimum = prop_schema.get("minimum")
        if minimum is not None and value < minimum:
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be >= {minimum}.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        maximum = prop_schema.get("maximum")
        if maximum is not None and value > maximum:
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be <= {maximum}.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        return value

    if expected_type == "number":
        if not _is_finite_number(value):
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be a finite number.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        minimum = prop_schema.get("minimum")
        if minimum is not None and value < minimum:
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be >= {minimum}.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        maximum = prop_schema.get("maximum")
        if maximum is not None and value > maximum:
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be <= {maximum}.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        return float(value)

    if expected_type == "boolean":
        if not isinstance(value, bool):
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be a boolean.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        return value

    if expected_type == "array":
        if not isinstance(value, list):
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be an array.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        min_items = prop_schema.get("minItems")
        if min_items is not None and len(value) < min_items:
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must contain at least {min_items} item(s).',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        max_items = prop_schema.get("maxItems")
        if max_items is not None and len(value) > max_items:
            raise ToolRegistryError(
                f'Tool argument "{field_name}" cannot contain more than {max_items} item(s).',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        item_schema = prop_schema.get("items")
        if isinstance(item_schema, dict):
            return [
                _validate_property_value(f"{field_name}[{idx}]", item, item_schema)
                for idx, item in enumerate(value)
            ]
        return list(value)

    if expected_type == "object":
        if not isinstance(value, dict):
            raise ToolRegistryError(
                f'Tool argument "{field_name}" must be a JSON object.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        max_props = prop_schema.get("maxProperties")
        if max_props is not None and len(value) > max_props:
            raise ToolRegistryError(
                f'Tool argument "{field_name}" cannot contain more than {max_props} entries.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )
        obj_props = prop_schema.get("properties")
        additional_schema = prop_schema.get("additionalProperties", True)
        validated_obj: dict[str, Any] = {}
        for raw_key, raw_val in value.items():
            if not isinstance(raw_key, str) or not raw_key.strip():
                raise ToolRegistryError(
                    f'Keys in tool argument "{field_name}" must be non-empty strings.',
                    400,
                    "INVALID_TOOL_ARGUMENTS",
                )
            key = raw_key.strip()
            if isinstance(obj_props, dict) and key in obj_props:
                validated_obj[key] = _validate_property_value(
                    f"{field_name}.{key}", raw_val, obj_props[key]
                )
            elif additional_schema is False:
                raise ToolRegistryError(
                    f'Unsupported key "{key}" in tool argument "{field_name}".',
                    400,
                    "INVALID_TOOL_ARGUMENTS",
                )
            elif isinstance(additional_schema, dict):
                validated_obj[key] = _validate_property_value(
                    f"{field_name}.{key}", raw_val, additional_schema
                )
            else:
                validated_obj[key] = raw_val
        return validated_obj

    return value


class ToolRegistry:
    """Centralized, extensible registry for validated AI agent and workflow tools."""

    def __init__(self) -> None:
        self._tools: dict[str, ToolDefinition] = {}

    def register(self, tool: ToolDefinition) -> None:
        if not isinstance(tool.name, str) or not _TOOL_NAME_RE.match(tool.name):
            raise ToolRegistryError(
                "Tool name must be 2-64 lowercase alphanumeric/underscore characters starting with a letter.",
                400,
                "INVALID_TOOL_DEFINITION",
            )
        if not isinstance(tool.description, str) or not tool.description.strip():
            raise ToolRegistryError(
                f'Tool "{tool.name}" must define a non-empty description.',
                400,
                "INVALID_TOOL_DEFINITION",
            )
        if (
            not isinstance(tool.input_schema, dict)
            or tool.input_schema.get("type") != "object"
            or not isinstance(tool.input_schema.get("properties"), dict)
        ):
            raise ToolRegistryError(
                f'Tool "{tool.name}" must define an object JSON Schema with "properties".',
                400,
                "INVALID_TOOL_DEFINITION",
            )
        if tool.name in self._tools:
            raise ToolRegistryError(
                f'Tool "{tool.name}" is already registered.',
                400,
                "DUPLICATE_TOOL",
            )
        self._tools[tool.name] = tool

    def has(self, name: str) -> bool:
        return name in self._tools

    def get(self, name: str) -> ToolDefinition:
        if not isinstance(name, str) or name not in self._tools:
            raise ToolRegistryError(
                f'Tool "{name}" is not registered.',
                404,
                "UNKNOWN_TOOL",
            )
        return self._tools[name]

    def list_tools(self, *, include_kb_tools: bool = True) -> list[ToolDefinition]:
        return [
            tool
            for tool in self._tools.values()
            if include_kb_tools or not tool.requires_knowledge_base
        ]

    def subset(self, allowed_names: Sequence[str]) -> "ToolRegistry":
        """Creates a restricted registry containing only the specified registered tools."""
        scoped = ToolRegistry()
        seen: set[str] = set()
        for raw_name in allowed_names:
            tool = self.get(raw_name)
            if tool.name not in seen:
                seen.add(tool.name)
                scoped.register(tool)
        return scoped

    def to_public_specs(self, *, include_kb_tools: bool = True) -> list[dict[str, Any]]:
        return [
            tool.to_public_spec()
            for tool in self.list_tools(include_kb_tools=include_kb_tools)
        ]

    def to_gemini_declarations(
        self, *, include_kb_tools: bool = True
    ) -> list[genai_types.FunctionDeclaration]:
        return [
            tool.to_gemini_declaration()
            for tool in self.list_tools(include_kb_tools=include_kb_tools)
        ]

    def validate_arguments(
        self, tool: ToolDefinition, raw_args: Any
    ) -> dict[str, Any]:
        if raw_args is None:
            args_dict: dict[str, Any] = {}
        elif isinstance(raw_args, dict):
            args_dict = raw_args
        else:
            raise ToolRegistryError(
                f'Arguments for tool "{tool.name}" must be a JSON object.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )

        schema = tool.input_schema
        properties: dict[str, Any] = schema.get("properties", {})
        required: list[str] = list(schema.get("required", []))
        additional_allowed = schema.get("additionalProperties", True)

        if additional_allowed is False:
            unknown = [key for key in args_dict if key not in properties]
            if unknown:
                raise ToolRegistryError(
                    f'Unsupported argument(s) for tool "{tool.name}": {", ".join(unknown)}.',
                    400,
                    "INVALID_TOOL_ARGUMENTS",
                )

        missing = [req for req in required if req not in args_dict or args_dict[req] is None]
        if missing:
            raise ToolRegistryError(
                f'Missing required argument(s) for tool "{tool.name}": {", ".join(missing)}.',
                400,
                "INVALID_TOOL_ARGUMENTS",
            )

        validated: dict[str, Any] = {}
        for key, raw_val in args_dict.items():
            if raw_val is None:
                continue
            prop_schema = properties.get(key)
            if not isinstance(prop_schema, dict):
                validated[key] = raw_val
                continue
            validated[key] = _validate_property_value(key, raw_val, prop_schema)

        return validated

    async def execute(
        self,
        name: str,
        raw_args: Any,
        context: ToolExecutionContext | None = None,
    ) -> dict[str, Any]:
        tool = self.get(name)
        ctx = context or ToolExecutionContext()

        if tool.requires_knowledge_base and not ctx.knowledge_base_id:
            raise ToolRegistryError(
                f'Tool "{tool.name}" requires an active knowledgeBaseId scope.',
                400,
                "KNOWLEDGE_BASE_SCOPE_REQUIRED",
            )

        validated_args = self.validate_arguments(tool, raw_args)
        result = await tool.handler(validated_args, ctx)
        if not isinstance(result, dict):
            raise ToolRegistryError(
                f'Tool "{tool.name}" returned an invalid result payload.',
                500,
                "TOOL_EXECUTION_ERROR",
            )
        return result
