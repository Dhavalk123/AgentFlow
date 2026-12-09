from dataclasses import dataclass
from typing import Any, Callable, Literal

SUMMARY_LENGTHS: tuple[str, ...] = ("short", "medium", "long")
SummaryLength = Literal["short", "medium", "long"]

TONE_OPTIONS: tuple[str, ...] = ("neutral", "professional", "casual", "concise")
ToneOption = Literal["neutral", "professional", "casual", "concise"]

SUMMARY_FORMATS: tuple[str, ...] = ("paragraph", "bullets")
SummaryOutputFormat = Literal["paragraph", "bullets"]

EXTRACTION_FORMATS: tuple[str, ...] = ("json", "markdown", "bullets")
ExtractionOutputFormat = Literal["json", "markdown", "bullets"]

EXTRACTION_FIELD_TYPES: tuple[str, ...] = ("string", "number", "boolean")
ExtractionFieldType = Literal["string", "number", "boolean"]

GENERAL_FORMATS: tuple[str, ...] = ("text", "bullets", "json")
GeneralOutputFormat = Literal["text", "bullets", "json"]

PromptTemplateId = Literal["summarization", "extraction", "general", "rag"]


@dataclass(frozen=True)
class RenderedPrompt:
    prompt: str
    system_instruction: str | None = None


@dataclass(frozen=True)
class TemplateParameterSpec:
    name: str
    type: Literal["string", "string[]", "enum", "object"]
    required: bool
    description: str
    allowed_values: tuple[str, ...] | None = None
    default_value: str | None = None

    def to_dict(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "name": self.name,
            "type": self.type,
            "required": self.required,
            "description": self.description,
        }
        if self.allowed_values is not None:
            data["allowedValues"] = list(self.allowed_values)
        if self.default_value is not None:
            data["defaultValue"] = self.default_value
        return data


@dataclass(frozen=True)
class PromptTemplateInfo:
    id: PromptTemplateId
    name: str
    description: str
    parameters: tuple[TemplateParameterSpec, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "parameters": [spec.to_dict() for spec in self.parameters],
        }


@dataclass(frozen=True)
class PromptTemplate(PromptTemplateInfo):
    render: Callable[[dict[str, Any]], RenderedPrompt]


def wrap_source_data(tag_name: str, content: str) -> str:
    """Wraps user-supplied text in XML-style tags and escapes closing tags."""
    safe_content = content.replace(f"</{tag_name}>", f"&lt;/{tag_name}&gt;")
    return f"<{tag_name}>\n{safe_content}\n</{tag_name}>"

