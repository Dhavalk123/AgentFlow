from dataclasses import dataclass
import math
import re
from typing import Any, Awaitable, Callable, Sequence
from .chunking_service import TextChunk, chunk_text
from .embedding_service import EmbedBatchFn, MAX_EMBEDDING_TEXT_LENGTH, generate_embedding
from .llm_service import LLMResponse, generate_ai_response
from .errors import LLMServiceError, RagServiceError
from .prompt_service import (
    MAX_PROMPT_LENGTH,
    MAX_SYSTEM_INSTRUCTION_LENGTH,
    render_prompt,
)
from .prompts.rag import rag_prompt
from .prompts.types import TONE_OPTIONS
from .retrieval_service import (
    DEFAULT_TOP_K,
    MAX_RETRIEVAL_CHUNKS,
    embed_document_chunks,
    search_embedded_chunks,
)

LLMGeneratorFn = Callable[[str, str | None], Awaitable[LLMResponse]]

_ALLOWED_RAG_KEYS = frozenset(
    {"question", "chunks", "text", "chunkSize", "overlap", "topK", "minScore", "tone"}
)
_BRACKETED_SOURCE_RE = re.compile(r"\[[^\]]*\bsource\b[^\]]*\]", re.IGNORECASE)
_SOURCE_ID_RE = re.compile(r"\bsource\s+(\d+)\b", re.IGNORECASE)


@dataclass(frozen=True)
class _ChunkRecord:
    chunk: TextChunk
    metadata: dict[str, Any] | None = None


def _is_strict_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _normalize_chunks(raw_chunks: Any) -> list[_ChunkRecord]:
    if not isinstance(raw_chunks, (list, tuple)) or len(raw_chunks) == 0:
        raise RagServiceError(
            'Parameter "chunks" must be a non-empty list of document chunks.',
            400,
            "INVALID_RAG_INPUT",
        )

    if len(raw_chunks) > MAX_RETRIEVAL_CHUNKS:
        raise RagServiceError(
            f'Chunk count ({len(raw_chunks)}) exceeds the per-request limit of {MAX_RETRIEVAL_CHUNKS} chunks.',
            400,
            "RAG_LIMIT_EXCEEDED",
        )

    seen_ids: set[int] = set()
    normalized: list[_ChunkRecord] = []

    for index, item in enumerate(raw_chunks):
        if isinstance(item, TextChunk):
            chunk_id = item.id
            chunk_text_val = item.text.strip()
            start_idx = item.start_index
            end_idx = item.end_index
            char_count = item.character_count
            extra_meta = None
        elif isinstance(item, dict):
            chunk_id = item.get("id")
            raw_text = item.get("text")
            if not isinstance(raw_text, str):
                raise RagServiceError(
                    f'Chunk at index {index} must have a string "text".',
                    400,
                    "INVALID_RAG_INPUT",
                )
            chunk_text_val = raw_text.strip()
            start_idx = item.get("startIndex")
            end_idx = item.get("endIndex")
            char_count = item.get("characterCount")
            raw_meta = item.get("metadata")
            if raw_meta is not None and not isinstance(raw_meta, dict):
                raise RagServiceError(
                    f'Chunk at index {index} "metadata" must be a JSON object when provided.',
                    400,
                    "INVALID_RAG_INPUT",
                )
            extra_meta = dict(raw_meta) if isinstance(raw_meta, dict) else None
        else:
            raise RagServiceError(
                f"Chunk at index {index} must be a chunk object.",
                400,
                "INVALID_RAG_INPUT",
            )

        if not _is_strict_int(chunk_id) or chunk_id <= 0:
            raise RagServiceError(
                f'Chunk at index {index} must have a positive integer "id".',
                400,
                "INVALID_RAG_INPUT",
            )
        if chunk_id in seen_ids:
            raise RagServiceError(
                f"Duplicate chunk id ({chunk_id}) is not allowed.",
                400,
                "INVALID_RAG_INPUT",
            )
        seen_ids.add(chunk_id)

        if not chunk_text_val:
            raise RagServiceError(
                f'Chunk {chunk_id} "text" cannot be empty.',
                400,
                "INVALID_RAG_INPUT",
            )
        if len(chunk_text_val) > MAX_EMBEDDING_TEXT_LENGTH:
            raise RagServiceError(
                f'Chunk {chunk_id} "text" exceeds maximum length of {MAX_EMBEDDING_TEXT_LENGTH} characters.',
                400,
                "INVALID_RAG_INPUT",
            )

        resolved_start = 0 if start_idx is None else start_idx
        resolved_char_count = len(chunk_text_val) if char_count is None else char_count
        resolved_end = (
            resolved_start + len(chunk_text_val) if end_idx is None else end_idx
        )

        if (
            not _is_strict_int(resolved_start)
            or resolved_start < 0
            or not _is_strict_int(resolved_end)
            or resolved_end < resolved_start
            or not _is_strict_int(resolved_char_count)
            or resolved_char_count <= 0
        ):
            raise RagServiceError(
                f"Chunk {chunk_id} has invalid offset or characterCount metadata.",
                400,
                "INVALID_RAG_INPUT",
            )

        normalized.append(
            _ChunkRecord(
                chunk=TextChunk(
                    id=chunk_id,
                    text=chunk_text_val,
                    start_index=resolved_start,
                    end_index=resolved_end,
                    character_count=resolved_char_count,
                ),
                metadata=extra_meta,
            )
        )

    return normalized


def _validate_rag_params(raw_params: Any) -> dict[str, Any]:
    if not isinstance(raw_params, dict):
        raise RagServiceError(
            "RAG parameters must be a JSON object.",
            400,
            "INVALID_RAG_INPUT",
        )

    unknown_keys = [key for key in raw_params if key not in _ALLOWED_RAG_KEYS]
    if unknown_keys:
        raise RagServiceError(
            f'Unsupported parameter(s): {", ".join(unknown_keys)}.',
            400,
            "INVALID_RAG_INPUT",
        )

    raw_question = raw_params.get("question")
    if not isinstance(raw_question, str) or not raw_question.strip():
        raise RagServiceError(
            'Parameter "question" must be a non-empty string.',
            400,
            "INVALID_RAG_INPUT",
        )

    trimmed_question = raw_question.strip()
    if len(trimmed_question) > MAX_EMBEDDING_TEXT_LENGTH:
        raise RagServiceError(
            f'Parameter "question" exceeds maximum length of {MAX_EMBEDDING_TEXT_LENGTH} characters.',
            400,
            "INVALID_RAG_INPUT",
        )

    raw_top_k = raw_params.get("topK")
    top_k = DEFAULT_TOP_K if raw_top_k is None else raw_top_k
    if not _is_strict_int(top_k) or top_k <= 0 or top_k > MAX_RETRIEVAL_CHUNKS:
        raise RagServiceError(
            f'Parameter "topK" must be an integer between 1 and {MAX_RETRIEVAL_CHUNKS}.',
            400,
            "INVALID_RAG_INPUT",
        )

    min_score = raw_params.get("minScore")
    if min_score is not None:
        if (
            not isinstance(min_score, (int, float))
            or isinstance(min_score, bool)
            or not math.isfinite(min_score)
            or min_score < -1.0
            or min_score > 1.0
        ):
            raise RagServiceError(
                'Parameter "minScore" must be a finite number between -1 and 1.',
                400,
                "INVALID_RAG_INPUT",
            )

    tone = raw_params.get("tone")
    if tone is not None and (not isinstance(tone, str) or tone not in TONE_OPTIONS):
        raise RagServiceError(
            f'Invalid value for "tone". Allowed values: {", ".join(TONE_OPTIONS)}.',
            400,
            "INVALID_RAG_INPUT",
        )

    has_chunks = raw_params.get("chunks") is not None
    has_text = raw_params.get("text") is not None
    if has_chunks and has_text:
        raise RagServiceError(
            'Provide either "chunks" or "text", not both.',
            400,
            "INVALID_RAG_INPUT",
        )
    if not has_chunks and not has_text:
        raise RagServiceError(
            'Either "chunks" or "text" is required.',
            400,
            "INVALID_RAG_INPUT",
        )

    if has_chunks:
        chunk_records = _normalize_chunks(raw_params.get("chunks"))
    else:
        generated_chunks = chunk_text(
            raw_params.get("text"),  # type: ignore[arg-type]
            chunk_size=raw_params.get("chunkSize"),
            overlap=raw_params.get("overlap"),
        )
        if len(generated_chunks) > MAX_RETRIEVAL_CHUNKS:
            raise RagServiceError(
                f'Source text produces {len(generated_chunks)} chunks, exceeding the per-request limit of {MAX_RETRIEVAL_CHUNKS}. Increase "chunkSize" or shorten the input.',
                400,
                "RAG_LIMIT_EXCEEDED",
            )
        chunk_records = [_ChunkRecord(chunk=c, metadata=None) for c in generated_chunks]

    return {
        "question": trimmed_question,
        "chunk_records": chunk_records,
        "top_k": top_k,
        "min_score": float(min_score) if min_score is not None else None,
        "tone": tone,
    }


def deduplicate_retrieved_chunks(
    ranked_chunks: Sequence[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Removes duplicate chunk texts in descending score order while keeping metadata."""
    seen_texts: set[str] = set()
    deduplicated: list[dict[str, Any]] = []

    for item in ranked_chunks:
        normalized_text = " ".join(str(item["text"]).split())
        if normalized_text in seen_texts:
            continue
        seen_texts.add(normalized_text)
        deduplicated.append(item)

    return deduplicated


def _select_context_within_budget(
    question: str,
    candidates: Sequence[dict[str, Any]],
    tone: str | None,
) -> tuple[list[dict[str, Any]], str]:
    """Selects highest-ranked chunks that fit inside MAX_PROMPT_LENGTH with prompt overhead."""
    selected: list[dict[str, Any]] = []
    blocks: list[str] = []

    for candidate in candidates:
        next_block = f'[Source {candidate["id"]}]\n{candidate["text"]}'
        candidate_context = "\n\n".join([*blocks, next_block])

        render_params: dict[str, Any] = {
            "question": question,
            "context": candidate_context,
        }
        if tone is not None:
            render_params["tone"] = tone

        rendered = rag_prompt.render(render_params)
        prompt_len = len(rendered.prompt.strip())
        system_len = len((rendered.system_instruction or "").strip())

        if prompt_len > MAX_PROMPT_LENGTH or system_len > MAX_SYSTEM_INSTRUCTION_LENGTH:
            break

        selected.append(candidate)
        blocks.append(next_block)

    if not selected:
        raise RagServiceError(
            f"Unable to fit question and retrieved context within the {MAX_PROMPT_LENGTH}-character prompt limit.",
            400,
            "RAG_LIMIT_EXCEEDED",
        )

    return selected, "\n\n".join(blocks)


def validate_source_references(
    answer: str, valid_source_ids: set[int]
) -> list[int]:
    """Validates that every cited source reference in the answer exists in supplied context."""
    cited_ids: list[int] = []
    seen_cited: set[int] = set()

    for bracket in _BRACKETED_SOURCE_RE.findall(answer):
        ids_in_bracket = [int(match) for match in _SOURCE_ID_RE.findall(bracket)]
        if not ids_in_bracket:
            raise RagServiceError(
                f"Generated answer contained an unrecognized source citation: {bracket}",
                502,
                "INVALID_SOURCE_REFERENCE",
            )
        for src_id in ids_in_bracket:
            if src_id not in valid_source_ids:
                raise RagServiceError(
                    f"Generated answer referenced unknown source [Source {src_id}].",
                    502,
                    "INVALID_SOURCE_REFERENCE",
                )
            if src_id not in seen_cited:
                seen_cited.add(src_id)
                cited_ids.append(src_id)

    for raw_id in _SOURCE_ID_RE.findall(answer):
        src_id = int(raw_id)
        if src_id not in valid_source_ids:
            raise RagServiceError(
                f"Generated answer referenced unknown source [Source {src_id}].",
                502,
                "INVALID_SOURCE_REFERENCE",
            )
        if src_id not in seen_cited:
            seen_cited.add(src_id)
            cited_ids.append(src_id)

    return cited_ids


async def answer_question_with_rag(
    params: dict[str, Any],
    *,
    generate_fn: LLMGeneratorFn | None = None,
    embed_batch_fn: EmbedBatchFn | None = None,
) -> dict[str, Any]:
    """Runs retrieval, deduplication, prompt-budget selection, and grounded answer generation."""
    validated = _validate_rag_params(params)
    chunk_records: list[_ChunkRecord] = validated["chunk_records"]
    metadata_by_id: dict[int, dict[str, Any] | None] = {
        rec.chunk.id: rec.metadata for rec in chunk_records
    }

    doc_result = await embed_document_chunks(
        [rec.chunk for rec in chunk_records],
        embed_batch_fn=embed_batch_fn,
    )
    query_result = await generate_embedding(
        validated["question"],
        purpose="query",
        embed_batch_fn=embed_batch_fn,
    )

    raw_ranked = search_embedded_chunks(
        query_result.embedding,
        doc_result.embedded_chunks,
        top_k=len(chunk_records),
        min_score=validated["min_score"],
        query_model=query_result.model,
        document_model=doc_result.model,
        expected_dimensions=doc_result.dimensions,
    )

    if validated["min_score"] is None:
        relevant_ranked = [item for item in raw_ranked if item["score"] > 0.0]
    else:
        relevant_ranked = raw_ranked

    retrieved_count = len(relevant_ranked)
    if retrieved_count == 0:
        return {
            "answer": "Insufficient context: no relevant document chunks were found to answer this question.",
            "sources": [],
            "sourceReferences": [],
            "retrievedChunks": 0,
            "usedChunks": 0,
            "contextCharacterCount": 0,
            "model": None,
            "insufficientContext": True,
        }

    deduplicated = deduplicate_retrieved_chunks(relevant_ranked)[: validated["top_k"]]
    used_chunks, context_str = _select_context_within_budget(
        validated["question"],
        deduplicated,
        validated["tone"],
    )

    render_params: dict[str, Any] = {
        "question": validated["question"],
        "context": context_str,
    }
    if validated["tone"] is not None:
        render_params["tone"] = validated["tone"]

    rendered = render_prompt("rag", render_params)
    generator = generate_fn or generate_ai_response
    llm_response = await generator(rendered.prompt, rendered.system_instruction)

    answer_text = llm_response.text.strip()
    if not answer_text:
        raise LLMServiceError(
            "AI provider returned an empty response.",
            502,
            "PROVIDER_ERROR",
        )

    valid_ids = {item["id"] for item in used_chunks}
    cited_ids = validate_source_references(answer_text, valid_ids)
    cited_set = set(cited_ids)

    sources: list[dict[str, Any]] = []
    for item in used_chunks:
        source_entry: dict[str, Any] = {
            "id": item["id"],
            "reference": f'[Source {item["id"]}]',
            "text": item["text"],
            "score": item["score"],
            "cited": item["id"] in cited_set,
            "startIndex": item["startIndex"],
            "endIndex": item["endIndex"],
            "characterCount": item["characterCount"],
        }
        chunk_meta = metadata_by_id.get(item["id"])
        if chunk_meta:
            source_entry["metadata"] = chunk_meta
        sources.append(source_entry)

    return {
        "answer": answer_text,
        "sources": sources,
        "sourceReferences": [f"[Source {src_id}]" for src_id in cited_ids],
        "retrievedChunks": retrieved_count,
        "usedChunks": len(used_chunks),
        "contextCharacterCount": len(context_str),
        "model": llm_response.model,
        "insufficientContext": False,
    }
