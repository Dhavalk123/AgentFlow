import json
import pytest
from app.ai_core.errors import ExtractorServiceError, LLMServiceError, PromptServiceError
from app.ai_core.extractor_service import MAX_FIELD_NAME_LENGTH, extract_data
from app.ai_core.llm_service import LLMResponse, MAX_PROMPT_LENGTH


@pytest.mark.anyio
async def test_extract_data_primitives_and_arrays() -> None:
    captured_prompt = ""
    captured_system: str | None = None

    async def mock_generate(prompt: str, system: str | None) -> LLMResponse:
        nonlocal captured_prompt, captured_system
        captured_prompt = prompt
        captured_system = system
        return LLMResponse(
            text=json.dumps(
                {
                    "invoice_id": "INV-101",
                    "company": "Acme Corp",
                    "amount": 450.5,
                    "paid": True,
                    "tags": ["urgent", "hardware"],
                }
            ),
            model="mock-gemini",
        )

    result = await extract_data(
        {
            "text": "Invoice #INV-101 for Acme Corp total $450.50, paid: true.",
            "fields": ["invoice_id", "company", "amount", "paid", "tags"],
            "tone": "concise",
        },
        generate_fn=mock_generate,
    )

    assert "<requested_fields>" in captured_prompt
    assert "<source_data>" in captured_prompt
    assert captured_system is not None
    assert "single valid JSON object" in captured_system
    assert "never invent" in captured_system

    assert result == {
        "data": {
            "invoice_id": "INV-101",
            "company": "Acme Corp",
            "amount": 450.5,
            "paid": True,
            "tags": ["urgent", "hardware"],
        },
        "model": "mock-gemini",
        "requestedFields": ["invoice_id", "company", "amount", "paid", "tags"],
        "extractedFields": 5,
        "missingFields": [],
    }


@pytest.mark.anyio
async def test_extract_data_missing_fields_as_null() -> None:
    async def mock_generate(_p: str, _s: str | None) -> LLMResponse:
        return LLMResponse(
            text=json.dumps({"name": "Jane Doe", "email": None, "phone": None}),
            model="mock-gemini",
        )

    result = await extract_data(
        {"text": "Contact Jane Doe.", "fields": ["name", "email", "phone"]},
        generate_fn=mock_generate,
    )
    assert result["data"] == {"name": "Jane Doe", "email": None, "phone": None}
    assert result["extractedFields"] == 1
    assert result["missingFields"] == ["email", "phone"]


@pytest.mark.anyio
async def test_extract_data_accepts_single_markdown_json_block() -> None:
    async def mock_generate(_p: str, _s: str | None) -> LLMResponse:
        return LLMResponse(
            text='```json\n{\n  "order_id": "42",\n  "status": "shipped"\n}\n```',
            model="mock-gemini",
        )

    result = await extract_data(
        {"text": "Order #42 shipped.", "fields": ["order_id", "status"]},
        generate_fn=mock_generate,
    )
    assert result["data"] == {"order_id": "42", "status": "shipped"}


@pytest.mark.anyio
async def test_extract_data_rejects_malformed_json_and_invalid_schemas() -> None:
    bad_outputs = [
        "",
        "not valid json",
        'Here is your JSON:\n{"name":"Alice"}',
        '```json\n{"name":"Alice"}\n```\nDone!',
        '```json\n{"name":"Alice"}\n```\n```json\n{"name":"Bob"}\n```',
        '["Alice"]',
        '"Alice"',
        "null",
        json.dumps({}),  # missing field
        json.dumps({"name": "Alice", "extra": "bad"}),  # unexpected field
        json.dumps({"name": {"nested": "bad"}}),  # nested object
        json.dumps({"name": [{"nested": "bad"}]}),  # object in array
    ]

    for bad_text in bad_outputs:
        async def mock_generate(_p: str, _s: str | None, out: str = bad_text) -> LLMResponse:
            return LLMResponse(text=out, model="mock-gemini")

        with pytest.raises(ExtractorServiceError) as exc_info:
            await extract_data(
                {"text": "Alice joined.", "fields": ["name"]},
                generate_fn=mock_generate,
            )
        assert exc_info.value.code == "INVALID_AI_OUTPUT"
        assert exc_info.value.status_code == 502


@pytest.mark.anyio
async def test_extract_data_rejects_bad_and_unsafe_fields_without_calling_ai() -> None:
    called = False

    async def mock_generate(_p: str, _s: str | None) -> LLMResponse:
        nonlocal called
        called = True
        return LLMResponse(text="{}", model="mock")

    bad_field_lists = [
        [],
        [""],
        ["name", "name"],
        [" name ", "name"],
        ["a" * (MAX_FIELD_NAME_LENGTH + 1)],
        ["__proto__"],
        ["constructor"],
        ["prototype"],
    ]

    for fields in bad_field_lists:
        with pytest.raises(PromptServiceError) as exc_info:
            await extract_data(
                {"text": "Valid source text.", "fields": fields},
                generate_fn=mock_generate,
            )
        assert exc_info.value.code == "INVALID_PARAMETERS"
        assert exc_info.value.status_code == 400

    for bad_payload in [
        {"text": "   ", "fields": ["name"]},
        {"text": "Valid.", "fields": ["name"], "format": "markdown"},
        {"text": "a" * MAX_PROMPT_LENGTH, "fields": ["name"]},
    ]:
        with pytest.raises(PromptServiceError):
            await extract_data(bad_payload, generate_fn=mock_generate)

    assert called is False


@pytest.mark.anyio
async def test_extract_data_propagates_provider_errors() -> None:
    async def mock_generate(_p: str, _s: str | None) -> LLMResponse:
        raise LLMServiceError("Rate limited", 429, "RATE_LIMIT")

    with pytest.raises(LLMServiceError) as exc_info:
        await extract_data(
            {"text": "Valid text.", "fields": ["name"]},
            generate_fn=mock_generate,
        )
    assert exc_info.value.code == "RATE_LIMIT"
    assert exc_info.value.status_code == 429

