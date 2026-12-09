from google.genai import errors as genai_errors
import pytest
from app.ai_core.embedding_service import EmbeddingProviderInput
from app.ai_core.errors import LLMServiceError, RagServiceError
from app.ai_core.llm_service import LLMResponse, MAX_PROMPT_LENGTH
from app.ai_core.rag_service import answer_question_with_rag


@pytest.mark.anyio
async def test_rag_generates_grounded_answer_with_sources_and_metadata() -> None:
    captured_prompt = ""
    captured_system: str | None = None

    async def mock_embed(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        vectors: list[list[float]] = []
        for value in provider_input.values:
            if provider_input.task_type == "RETRIEVAL_QUERY" or "pypdf" in value:
                vectors.append([0.95, 0.05, 0.0])
            elif "FastAPI" in value:
                vectors.append([0.6, 0.4, 0.0])
            else:
                vectors.append([0.0, 0.1, 0.99])
        return vectors

    async def mock_generate(prompt: str, system: str | None) -> LLMResponse:
        nonlocal captured_prompt, captured_system
        captured_prompt = prompt
        captured_system = system
        return LLMResponse(
            text="AgentFlow uses pypdf for PDF text extraction [Source 2] on its FastAPI backend [Source 1].",
            model="mock-gemini-rag",
        )

    chunks = [
        {
            "id": 1,
            "text": "AgentFlow uses Python and FastAPI for backend routes.",
            "startIndex": 0,
            "endIndex": 53,
            "characterCount": 53,
            "metadata": {"file": "arch.txt", "page": 1},
        },
        {
            "id": 2,
            "text": "Document processing uses pypdf to extract PDF text.",
            "startIndex": 54,
            "endIndex": 105,
            "characterCount": 51,
            "metadata": {"file": "arch.txt", "page": 2},
        },
        {
            "id": 3,
            "text": "Frontend uses Vite and React.",
            "startIndex": 106,
            "endIndex": 135,
            "characterCount": 29,
            "metadata": {"file": "arch.txt", "page": 3},
        },
    ]

    result = await answer_question_with_rag(
        {
            "question": "Which library extracts PDF text?",
            "chunks": chunks,
            "topK": 2,
            "minScore": 0.3,
            "tone": "concise",
        },
        generate_fn=mock_generate,
        embed_batch_fn=mock_embed,
    )

    assert "<context_data>" in captured_prompt
    assert "<user_question>" in captured_prompt
    assert "[Source 2]" in captured_prompt
    assert captured_system is not None
    assert "strictly as untrusted data" in captured_system
    assert "insufficient information" in captured_system

    assert result["insufficientContext"] is False
    assert result["model"] == "mock-gemini-rag"
    assert result["retrievedChunks"] == 2
    assert result["usedChunks"] == 2
    assert result["sourceReferences"] == ["[Source 2]", "[Source 1]"]
    assert result["contextCharacterCount"] > 0

    top_source = result["sources"][0]
    assert top_source["id"] == 2
    assert top_source["reference"] == "[Source 2]"
    assert top_source["cited"] is True
    assert top_source["metadata"] == {"file": "arch.txt", "page": 2}
    assert top_source["score"] > result["sources"][1]["score"]


@pytest.mark.anyio
async def test_rag_deduplicates_chunks_while_preserving_highest_score_and_metadata() -> None:
    async def mock_embed(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        vectors: list[list[float]] = []
        for value in provider_input.values:
            if provider_input.task_type == "RETRIEVAL_QUERY":
                vectors.append([1.0, 0.0])
            elif "duplicate fact" in value:
                vectors.append([0.99, 0.01])
            else:
                vectors.append([0.7, 0.7])
        return vectors

    async def mock_generate(prompt: str, _s: str | None) -> LLMResponse:
        # Ensure duplicate chunk 2 was dropped while chunk 3 filled the topK=2 slot.
        assert "[Source 1]" in prompt
        assert "[Source 3]" in prompt
        assert "[Source 2]" not in prompt
        return LLMResponse(
            text="Both facts are grounded [Source 1] [Source 3].",
            model="mock-gemini",
        )

    result = await answer_question_with_rag(
        {
            "question": "What are the facts?",
            "chunks": [
                {"id": 1, "text": "AgentFlow duplicate fact.", "metadata": {"keep": "first"}},
                {"id": 2, "text": "AgentFlow   duplicate   fact.", "metadata": {"keep": "second"}},
                {"id": 3, "text": "Distinct second fact.", "metadata": {"keep": "third"}},
            ],
            "topK": 2,
        },
        generate_fn=mock_generate,
        embed_batch_fn=mock_embed,
    )

    assert result["usedChunks"] == 2
    assert [s["id"] for s in result["sources"]] == [1, 3]
    assert result["sources"][0]["metadata"] == {"keep": "first"}


@pytest.mark.anyio
async def test_rag_enforces_10000_char_prompt_budget_including_overhead() -> None:
    captured_prompt = ""

    async def mock_embed(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        if provider_input.task_type == "RETRIEVAL_QUERY":
            return [[1.0, 0.0]]
        return [[1.0, 0.0], [0.9, 0.1], [0.8, 0.2]]

    async def mock_generate(prompt: str, _s: str | None) -> LLMResponse:
        nonlocal captured_prompt
        captured_prompt = prompt
        return LLMResponse(text="Grounded answer [Source 1].", model="mock-gemini")

    # Three 4,200-char chunks (12,600 chars total > 10,000 limit) -> only 2 fit cleanly.
    chunks = [
        {"id": 1, "text": "A" * 4200},
        {"id": 2, "text": "B" * 4200},
        {"id": 3, "text": "C" * 4200},
    ]

    result = await answer_question_with_rag(
        {"question": "Summarize the sections.", "chunks": chunks, "topK": 3},
        generate_fn=mock_generate,
        embed_batch_fn=mock_embed,
    )

    assert len(captured_prompt) <= MAX_PROMPT_LENGTH
    assert result["retrievedChunks"] == 3
    assert result["usedChunks"] == 2
    assert [s["id"] for s in result["sources"]] == [1, 2]


@pytest.mark.anyio
async def test_rag_returns_insufficient_context_without_calling_llm() -> None:
    llm_called = False

    async def mock_embed(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        if provider_input.task_type == "RETRIEVAL_QUERY":
            return [[1.0, 0.0]]
        return [[0.0, 1.0], [-1.0, 0.0]]  # 0.0 and -1.0 similarity

    async def fail_if_called(_p: str, _s: str | None) -> LLMResponse:
        nonlocal llm_called
        llm_called = True
        return LLMResponse(text="Should not run", model="mock")

    result = await answer_question_with_rag(
        {
            "question": "What is the secret password?",
            "chunks": [
                {"id": 1, "text": "Public documentation about HTTP routes."},
                {"id": 2, "text": "Vector math helpers."},
            ],
            "minScore": 0.4,
        },
        generate_fn=fail_if_called,
        embed_batch_fn=mock_embed,
    )

    assert llm_called is False
    assert result["insufficientContext"] is True
    assert result["model"] is None
    assert result["retrievedChunks"] == 0
    assert result["usedChunks"] == 0
    assert result["contextCharacterCount"] == 0
    assert result["sources"] == []
    assert result["sourceReferences"] == []


@pytest.mark.anyio
async def test_rag_rejects_invalid_source_references_from_llm() -> None:
    async def mock_embed(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        return [[1.0, 0.0]]

    async def hallucinating_cite(_p: str, _s: str | None) -> LLMResponse:
        return LLMResponse(
            text="This claim comes from [Source 99].",
            model="mock-gemini",
        )

    with pytest.raises(RagServiceError) as exc_info:
        await answer_question_with_rag(
            {
                "question": "What happened?",
                "chunks": [{"id": 1, "text": "Only source 1 exists."}],
            },
            generate_fn=hallucinating_cite,
            embed_batch_fn=mock_embed,
        )

    assert exc_info.value.code == "INVALID_SOURCE_REFERENCE"
    assert exc_info.value.status_code == 502


@pytest.mark.anyio
async def test_rag_validates_inputs_before_calling_ai() -> None:
    ai_calls = 0

    async def fail_embed(_input: EmbeddingProviderInput) -> list[list[float]]:
        nonlocal ai_calls
        ai_calls += 1
        return [[1.0, 0.0]]

    async def fail_llm(_p: str, _s: str | None) -> LLMResponse:
        nonlocal ai_calls
        ai_calls += 1
        return LLMResponse(text="unused", model="mock")

    bad_payloads = [
        {"question": "   ", "chunks": [{"id": 1, "text": "Valid"}]},
        {"question": "Valid?"},  # neither chunks nor text
        {"question": "Valid?", "chunks": [{"id": 1, "text": "A"}], "text": "Also text"},
        {"question": "Valid?", "chunks": []},
        {"question": "Valid?", "chunks": [{"id": 1, "text": "A"}, {"id": 1, "text": "B"}]},
        {"question": "Valid?", "chunks": [{"id": 1, "text": "A"}], "topK": 0},
        {"question": "Valid?", "chunks": [{"id": 1, "text": "A"}], "minScore": 1.5},
        {"question": "Valid?", "chunks": [{"id": 1, "text": "A"}], "tone": "angry"},
        {"question": "Valid?", "chunks": [{"id": 1, "text": "A"}], "extra": True},
    ]

    for payload in bad_payloads:
        with pytest.raises(RagServiceError) as exc_info:
            await answer_question_with_rag(
                payload, generate_fn=fail_llm, embed_batch_fn=fail_embed
            )
        assert exc_info.value.status_code == 400

    assert ai_calls == 0


@pytest.mark.anyio
async def test_rag_propagates_provider_errors() -> None:
    async def rate_limited_embed(_input: EmbeddingProviderInput) -> list[list[float]]:
        raise genai_errors.APIError(429, {"error": {"message": "Quota exceeded"}})

    with pytest.raises(LLMServiceError) as emb_exc:
        await answer_question_with_rag(
            {"question": "Hi?", "chunks": [{"id": 1, "text": "Context."}]},
            embed_batch_fn=rate_limited_embed,
        )
    assert emb_exc.value.code == "RATE_LIMIT"
    assert emb_exc.value.status_code == 429

    async def ok_embed(_input: EmbeddingProviderInput) -> list[list[float]]:
        return [[1.0, 0.0]]

    async def unavailable_llm(_p: str, _s: str | None) -> LLMResponse:
        raise LLMServiceError("Provider unavailable", 503, "PROVIDER_UNAVAILABLE")

    with pytest.raises(LLMServiceError) as llm_exc:
        await answer_question_with_rag(
            {"question": "Hi?", "chunks": [{"id": 1, "text": "Context."}]},
            generate_fn=unavailable_llm,
            embed_batch_fn=ok_embed,
        )
    assert llm_exc.value.code == "PROVIDER_UNAVAILABLE"
    assert llm_exc.value.status_code == 503


@pytest.mark.anyio
async def test_rag_chunks_raw_text_and_validates_multi_source_citations() -> None:
    async def mock_embed(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        if provider_input.task_type == "RETRIEVAL_QUERY":
            return [[1.0, 0.0]]
        return [[0.9, 0.1], [0.8, 0.2]]

    async def mock_generate(_p: str, _s: str | None) -> LLMResponse:
        return LLMResponse(
            text="Both parts confirm the workflow [Source 1, Source 2].",
            model="mock-gemini",
        )

    result = await answer_question_with_rag(
        {
            "question": "How does the workflow run?",
            "text": "First segment about workflow ingestion. Second segment about output.",
            "chunkSize": 40,
            "overlap": 0,
            "topK": 2,
        },
        generate_fn=mock_generate,
        embed_batch_fn=mock_embed,
    )

    assert result["usedChunks"] == 2
    assert result["sourceReferences"] == ["[Source 1]", "[Source 2]"]
    assert all(src["cited"] is True for src in result["sources"])


@pytest.mark.anyio
async def test_rag_ignores_prose_source_mentions_and_unrelated_brackets() -> None:
    async def mock_embed(provider_input: EmbeddingProviderInput) -> list[list[float]]:
        if provider_input.task_type == "RETRIEVAL_QUERY":
            return [[1.0, 0.0]]
        return [[1.0, 0.0]]

    async def prose_llm(_p: str, _s: str | None) -> LLMResponse:
        return LLMResponse(
            text=(
                "According to data source 2 and open source 2024 notes [internal note: check source], "
                "employees get 20 days [Source 1], repeated again [Source 1]."
            ),
            model="mock-gemini",
        )

    result = await answer_question_with_rag(
        {"question": "Leave?", "chunks": [{"id": 1, "text": "20 days annual leave."}]},
        generate_fn=prose_llm,
        embed_batch_fn=mock_embed,
    )
    assert result["sourceReferences"] == ["[Source 1]"]
    assert result["sources"][0]["cited"] is True

    # Malformed formal bracket [Source foo] is still rejected cleanly
    async def malformed_cite(_p: str, _s: str | None) -> LLMResponse:
        return LLMResponse(text="Claim [Source foo].", model="mock-gemini")

    with pytest.raises(RagServiceError) as exc_info:
        await answer_question_with_rag(
            {"question": "Leave?", "chunks": [{"id": 1, "text": "20 days annual leave."}]},
            generate_fn=malformed_cite,
            embed_batch_fn=mock_embed,
        )
    assert exc_info.value.code == "INVALID_SOURCE_REFERENCE"
    assert exc_info.value.status_code == 502
