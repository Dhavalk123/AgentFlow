"""Deterministic offline and bounded opt-in live evaluators for AgentFlow."""

import asyncio
from dataclasses import dataclass
import json
import os
import time
from typing import Any, Sequence
from unittest.mock import patch
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.ai_core.agent_service import AgentFunctionCall, AgentModelStepResult, run_agent
from app.ai_core.agent_team_service import _build_handoff_context, run_agent_team
from app.ai_core.builtin_tools import create_default_tool_registry
from app.ai_core.chunking_service import TextChunk, chunk_text
from app.ai_core.document_service import DocumentInput, process_document
from app.ai_core.embedding_service import (
    MAX_EMBEDDING_TEXT_LENGTH,
    EmbeddingProviderInput,
    generate_embedding,
    generate_embeddings,
)
from app.ai_core.errors import (
    ChunkingServiceError,
    DocumentServiceError,
    ExtractorServiceError,
    LLMServiceError,
    RagServiceError,
    ServiceError,
    VectorServiceError,
    WorkflowServiceError,
)
from app.ai_core.extractor_service import extract_data
from app.ai_core.llm_service import LLMResponse, generate_ai_response
from app.ai_core.prompt_service import list_prompt_templates, render_prompt
from app.ai_core.rag_service import answer_question_with_rag
from app.ai_core.retrieval_service import embed_document_chunks, search_embedded_chunks
from app.ai_core.summarizer_service import summarize_text
from app.ai_core.vector_service import (
    SimilarityCandidate,
    cosine_similarity,
    dot_product,
    rank_by_similarity,
    vector_magnitude,
)
from app.auth.concurrency import AIConcurrencyLimiter
from app.config.env import get_settings
from app.engine.validator import validate_workflow
from app.engine.workflow_service import run_workflow
from app.main import app

from .datasets import (
    CUSTOMER_ESCALATION_WORKFLOW,
    EXTRACTION_CASES,
    MULTI_AGENT_NOVATECH_TEAM,
    NOVATECH_REPORT_TEXT,
    RAG_CASES,
    RETRIEVAL_CORPUS,
    RETRIEVAL_QUERIES,
    SUMMARIZATION_CASES,
    build_minimal_pdf_bytes,
)
from .metrics import (
    accuracy,
    citation_validity_metrics,
    compute_latency_summary,
    field_level_accuracy,
    mean_reciprocal_rank,
    precision_at_k,
    recall_at_k,
)


@dataclass
class LiveRequestBudget:
    """Hard cap on external AI provider requests during controlled live evaluation."""

    max_requests: int
    used_requests: int = 0

    def try_consume(self, count: int = 1) -> bool:
        if self.used_requests + count > self.max_requests:
            return False
        self.used_requests += count
        return True


def _topic_vector(text: str) -> list[float]:
    """Deterministic 4-D orthogonal unit vector mapping synthetic topics in offline mode."""
    lower = text.lower()
    if any(k in lower for k in ("leave", "holiday", "carryover", "paid")):
        return [1.0, 0.0, 0.0, 0.0]
    if any(k in lower for k in ("argon2id", "token", "password", "cookie", "auth")):
        return [0.0, 1.0, 0.0, 0.0]
    if any(k in lower for k in ("severity", "sre", "outage", "paging", "sla")):
        return [0.0, 0.0, 1.0, 0.0]
    return [0.0, 0.0, 0.0, 1.0]


async def _mock_embed_batch(provider_input: EmbeddingProviderInput) -> list[list[float]]:
    return [_topic_vector(text) for text in provider_input.values]


async def evaluate_llm_offline() -> dict[str, Any]:
    class _FakeModels:
        async def generate_content(self, *, model: str, contents: str, config: Any = None):
            assert contents.strip()
            assert model
            assert config is not None
            return type(
                "Resp",
                (),
                {"text": "Structured confirmation: request handled under bounded system policy."},
            )()

    class _FakeAio:
        models = _FakeModels()

        async def aclose(self) -> None:
            return None

    class _FakeClient:
        aio = _FakeAio()

    cases: list[dict[str, Any]] = []
    with (
        patch.dict(os.environ, {"GOOGLE_GENERATIVE_AI_API_KEY": "eval-dummy-offline-key"}),
        patch("app.ai_core.llm_service.genai.Client", return_value=_FakeClient()),
    ):
        res = await generate_ai_response(
            "Confirm deployment readiness policy.",
            system_instruction="Respond concisely.",
        )
        ok_positive = bool(res.model) and "bounded system policy" in res.text
        cases.append({"id": "llm-basic-generation", "passed": ok_positive})

        neg_ok = False
        try:
            await generate_ai_response("   ")
        except ServiceError as exc:
            neg_ok = exc.status_code == 400 and exc.code == "INVALID_INPUT"
        cases.append({"id": "llm-empty-prompt-rejected", "passed": neg_ok})

    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "llm",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_prompts_offline() -> dict[str, Any]:
    templates = list_prompt_templates()
    template_ids = {t["id"] for t in templates}
    cases: list[dict[str, Any]] = [
        {
            "id": "prompts-registered-ids",
            "passed": {"summarization", "extraction", "general", "rag"}.issubset(template_ids),
        }
    ]

    rendered = render_prompt(
        "rag",
        {"question": "What is the leave limit?", "context": "Employees get 24 paid leave days.", "tone": "neutral"},
    )
    cases.append(
        {
            "id": "prompts-rag-isolation",
            "passed": (
                "24 paid leave days" in rendered.prompt
                and "What is the leave limit?" in rendered.prompt
                and bool(rendered.system_instruction)
            ),
        }
    )

    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "prompts",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_summarization_offline() -> dict[str, Any]:
    cases: list[dict[str, Any]] = []
    for case in SUMMARIZATION_CASES:
        async def mock_sum(prompt: str, _sys: str | None) -> LLMResponse:
            if "NovaTech" in prompt:
                return LLMResponse(
                    text="- NovaTech Q3 revenue reached 10 INR lakhs vs 7 INR lakhs cost.\n- On-time delivery hit 92%.",
                    model="mock-gemini-offline",
                )
            return LLMResponse(
                text="Acknowledge severity-4 outages in 15 minutes; handle billing in the 24-hour queue.",
                model="mock-gemini-offline",
            )

        res = await summarize_text(
            {
                "text": case["text"],
                "length": case["length"],
                "format": case["format"],
                "tone": case["tone"],
            },
            generate_fn=mock_sum,
        )
        keywords_ok = all(kw.lower() in res["summary"].lower() for kw in case["expectedKeywords"])
        bounds_ok = res["summaryWordCount"] > 0 and res["summaryWordCount"] <= res["originalWordCount"]
        cases.append(
            {
                "id": case["id"],
                "passed": keywords_ok and bounds_ok,
                "reductionPercentage": res["reductionPercentage"],
            }
        )

    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "summarization",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_extraction_offline() -> dict[str, Any]:
    cases: list[dict[str, Any]] = []
    field_scores: list[float] = []

    for case in EXTRACTION_CASES:
        if "invalidMockPayload" in case:
            async def mock_bad_extract(_p: str, _s: str | None, **_kw: Any) -> LLMResponse:
                return LLMResponse(
                    text=json.dumps(case["invalidMockPayload"]),
                    model="mock-gemini-offline",
                )

            rejected = False
            try:
                await extract_data(
                    {"text": case["text"], "fields": case["fields"], "fieldTypes": case["fieldTypes"]},
                    generate_fn=mock_bad_extract,
                )
            except ExtractorServiceError as exc:
                rejected = exc.code == case["expectErrorCode"]
            cases.append({"id": case["id"], "passed": rejected, "fieldAccuracy": None})
            continue

        expected_data = case["expectedData"]

        async def mock_good_extract(_p: str, _s: str | None, **_kw: Any) -> LLMResponse:
            return LLMResponse(
                text=json.dumps(expected_data),
                model="mock-gemini-offline",
            )

        res = await extract_data(
            {"text": case["text"], "fields": case["fields"], "fieldTypes": case["fieldTypes"]},
            generate_fn=mock_good_extract,
        )
        f_acc, per_field = field_level_accuracy(expected_data, res["data"])
        if f_acc is not None:
            field_scores.append(f_acc)
        cases.append(
            {
                "id": case["id"],
                "passed": f_acc == 1.0,
                "fieldAccuracy": f_acc,
                "perFieldMatch": per_field,
            }
        )

    passed = sum(1 for c in cases if c["passed"])
    avg_field_acc = round(sum(field_scores) / len(field_scores), 4) if field_scores else None
    return {
        "capability": "extraction",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "meanFieldAccuracy": avg_field_acc,
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_documents_offline() -> dict[str, Any]:
    cases: list[dict[str, Any]] = []

    txt_res = process_document(
        DocumentInput(
            content=b"Paragraph one.\n\nParagraph two with NovaTech Rs 10L.",
            filename="report.txt",
            mime_type="text/plain",
        ),
        chunk_size=30,
        overlap=5,
    )
    txt_ok = (
        txt_res["fileType"] == "txt"
        and txt_res["pageCount"] is None
        and txt_res["chunkCount"] >= 2
        and txt_res["chunks"][0]["endIndex"] == len(txt_res["chunks"][0]["text"])
    )
    cases.append({"id": "doc-txt-process-and-chunk", "passed": txt_ok})

    pdf_bytes = build_minimal_pdf_bytes("AgentFlow synthetic PDF verification text.")
    pdf_res = process_document(
        DocumentInput(
            content=pdf_bytes,
            filename="synthetic.pdf",
            mime_type="application/pdf",
        )
    )
    pdf_ok = (
        pdf_res["fileType"] == "pdf"
        and pdf_res["pageCount"] == 1
        and "AgentFlow synthetic PDF" in pdf_res["text"]
    )
    cases.append({"id": "doc-pdf-extract", "passed": pdf_ok})

    bad_mime_ok = False
    try:
        process_document(
            DocumentInput(content=b"not a pdf", filename="evil.exe", mime_type="application/octet-stream")
        )
    except DocumentServiceError as exc:
        bad_mime_ok = exc.code == "UNSUPPORTED_FILE_TYPE"
    cases.append({"id": "doc-unsupported-rejected", "passed": bad_mime_ok})

    bad_chunk_ok = False
    try:
        chunk_text("hello world", chunk_size=10, overlap=10)
    except ChunkingServiceError as exc:
        bad_chunk_ok = exc.code == "INVALID_CHUNK_OPTIONS"
    cases.append({"id": "doc-invalid-overlap-rejected", "passed": bad_chunk_ok})

    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "documents",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_embeddings_offline() -> dict[str, Any]:
    cases: list[dict[str, Any]] = []

    # 1. Vector count & dimension parity
    batch = await generate_embeddings(
        [doc["text"] for doc in RETRIEVAL_CORPUS],
        purpose="document",
        embed_batch_fn=_mock_embed_batch,
    )
    count_dim_ok = (
        len(batch.embeddings) == len(RETRIEVAL_CORPUS)
        and batch.dimensions == 4
        and all(len(vec) == 4 for vec in batch.embeddings)
    )
    cases.append({"id": "emb-count-and-dimensions", "passed": count_dim_ok})

    # 2. Non-finite & zero-magnitude vector rejection
    nan_rejected = False
    try:
        async def _nan_embed(_inp: EmbeddingProviderInput) -> list[list[float]]:
            return [[1.0, float("nan"), 0.0, 0.0]]

        await generate_embedding("finite check", embed_batch_fn=_nan_embed)
    except LLMServiceError as exc:
        nan_rejected = exc.status_code == 502 and exc.code == "PROVIDER_ERROR"
    cases.append({"id": "emb-non-finite-rejected", "passed": nan_rejected})

    # 3. Vector count mismatch & invalid input rejection
    mismatch_rejected = False
    try:
        async def _short_batch(_inp: EmbeddingProviderInput) -> list[list[float]]:
            return [[1.0, 0.0, 0.0, 0.0]]

        await generate_embeddings(["first", "second"], embed_batch_fn=_short_batch)
    except LLMServiceError as exc:
        mismatch_rejected = exc.status_code == 502 and exc.code == "PROVIDER_ERROR"

    invalid_input_rejected = False
    try:
        await generate_embedding("   ", embed_batch_fn=_mock_embed_batch)
    except LLMServiceError as exc:
        invalid_input_rejected = exc.status_code == 400 and exc.code == "INVALID_INPUT"

    overlength_rejected = False
    try:
        await generate_embedding("x" * (MAX_EMBEDDING_TEXT_LENGTH + 1), embed_batch_fn=_mock_embed_batch)
    except LLMServiceError as exc:
        overlength_rejected = exc.status_code == 400 and exc.code == "INVALID_INPUT"

    cases.append(
        {
            "id": "emb-count-mismatch-and-invalid-input",
            "passed": mismatch_rejected and invalid_input_rejected and overlength_rejected,
        }
    )

    # 4. Deterministic vector math & semantic similarity ordering
    dim_err_ok = False
    try:
        cosine_similarity([1.0, 0.0], [1.0, 0.0, 0.0])
    except VectorServiceError as exc:
        dim_err_ok = exc.code == "DIMENSION_MISMATCH"

    zero_err_ok = False
    try:
        cosine_similarity([0.0, 0.0], [1.0, 0.0])
    except VectorServiceError as exc:
        zero_err_ok = exc.code == "INVALID_VECTOR"

    ranked = rank_by_similarity(
        _topic_vector("annual paid leave"),
        [
            SimilarityCandidate(vector=_topic_vector("Argon2id auth"), metadata="security"),
            SimilarityCandidate(vector=_topic_vector("leave holiday carryover"), metadata="leave"),
        ],
        top_k=2,
    )
    sim_ok = (
        dim_err_ok
        and zero_err_ok
        and dot_product([1.0, 2.0], [3.0, 4.0]) == 11.0
        and vector_magnitude([3.0, 4.0]) == 5.0
        and ranked[0].metadata == "leave"
        and ranked[0].score > ranked[1].score
    )
    cases.append({"id": "emb-semantic-similarity-and-vector-guards", "passed": sim_ok})

    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "embeddings",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_retrieval_offline() -> dict[str, Any]:
    id_to_doc_id = {idx + 1: doc["id"] for idx, doc in enumerate(RETRIEVAL_CORPUS)}
    corpus_chunks = [
        TextChunk(
            id=idx + 1,
            text=doc["text"],
            start_index=0,
            end_index=len(doc["text"]),
            character_count=len(doc["text"]),
        )
        for idx, doc in enumerate(RETRIEVAL_CORPUS)
    ]
    embedded_corpus = await embed_document_chunks(
        corpus_chunks,
        embed_batch_fn=_mock_embed_batch,
    )

    k = 1
    precisions: list[float] = []
    recalls: list[float] = []
    mrr_inputs: list[tuple[Sequence[str], set[str]]] = []
    cases: list[dict[str, Any]] = []

    for q in RETRIEVAL_QUERIES:
        q_emb = await generate_embeddings([q["query"]], purpose="query", embed_batch_fn=_mock_embed_batch)
        ranked = search_embedded_chunks(
            q_emb.embeddings[0],
            embedded_corpus.embedded_chunks,
            top_k=len(RETRIEVAL_CORPUS),
            min_score=0.5,
            query_model=q_emb.model,
            document_model=embedded_corpus.model,
            expected_dimensions=embedded_corpus.dimensions,
        )
        retrieved_doc_ids = [
            id_to_doc_id.get(int(item["id"]), "")
            for item in ranked
        ]
        p1 = precision_at_k(retrieved_doc_ids, q["relevantIds"], k)
        r1 = recall_at_k(retrieved_doc_ids, q["relevantIds"], k)
        precisions.append(p1)
        recalls.append(r1)
        mrr_inputs.append((retrieved_doc_ids, q["relevantIds"]))
        cases.append(
            {
                "id": q["id"],
                "passed": p1 == 1.0 and r1 == 1.0,
                "precisionAt1": p1,
                "recallAt1": r1,
                "topRetrieved": retrieved_doc_ids[:k],
            }
        )

    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "retrieval",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "meanPrecisionAt1": round(sum(precisions) / len(precisions), 4),
        "meanRecallAt1": round(sum(recalls) / len(recalls), 4),
        "mrr": mean_reciprocal_rank(mrr_inputs),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_rag_offline() -> dict[str, Any]:
    cases: list[dict[str, Any]] = []
    citation_reports: list[dict[str, Any]] = []

    for case in RAG_CASES:
        chunks = [
            {
                "id": idx + 1,
                "text": item["text"],
                "metadata": {"docId": item["id"], "filename": item["filename"]},
            }
            for idx, item in enumerate(case["chunks"])
        ]

        async def mock_rag_llm(prompt: str, _sys: str | None) -> LLMResponse:
            import re
            found_ids = re.findall(r"\[Source (\d+)\]", prompt)
            first_id = found_ids[0] if len(found_ids) >= 1 else "1"
            second_id = found_ids[1] if len(found_ids) >= 2 else first_id
            return LLMResponse(
                text=f"Employees receive 24 paid leave days [Source {first_id}], and severity-5 outages page within 15 minutes [Source {second_id}].",
                model="mock-gemini-offline",
            )

        if case["expectedGroundable"]:
            async def mock_multi_query_embed(provider_input: EmbeddingProviderInput) -> list[list[float]]:
                if provider_input.task_type == "RETRIEVAL_QUERY":
                    # Strong affinity to both leave (dim 0) and incident (dim 2), orthogonal to security (dim 1)
                    return [[0.7071, 0.0, 0.7071, 0.0] for _ in provider_input.values]
                return [_topic_vector(t) for t in provider_input.values]

            res = await answer_question_with_rag(
                {"question": case["question"], "chunks": chunks, "topK": 2, "minScore": 0.4},
                generate_fn=mock_rag_llm,
                embed_batch_fn=mock_multi_query_embed,
            )
            cited_sources = [s for s in res["sources"] if s.get("cited")]
            valid_ids = {int(s["id"]) for s in res["sources"]}
            cited_ids = [int(s["id"]) for s in cited_sources]
            cite_stats = citation_validity_metrics(
                cited_ids=cited_ids,
                valid_ids=valid_ids,
                expected_grounding=True,
                actual_insufficient=res["insufficientContext"],
            )
            facts_ok = all(f in res["answer"] for f in case["expectedFacts"])
            passed_case = (
                cite_stats["groundingStatusCorrect"]
                and not cite_stats["hallucinatedCitation"]
                and len(cited_sources) == 2
                and facts_ok
            )
            citation_reports.append(cite_stats)
            cases.append({"id": case["id"], "passed": passed_case, **cite_stats})
        else:
            res = await answer_question_with_rag(
                {"question": case["question"], "chunks": chunks, "topK": 3, "minScore": 0.5},
                generate_fn=mock_rag_llm,
                embed_batch_fn=_mock_embed_batch,
            )
            cite_stats = citation_validity_metrics(
                cited_ids=[],
                valid_ids=set(),
                expected_grounding=False,
                actual_insufficient=res["insufficientContext"],
            )
            citation_reports.append(cite_stats)
            cases.append(
                {
                    "id": case["id"],
                    "passed": res["insufficientContext"] is True and res["model"] is None,
                    **cite_stats,
                }
            )

    # Also assert invalid fabricated citation detection
    fabricated_rejected = False
    try:
        async def bad_cite_llm(_p: str, _s: str | None) -> LLMResponse:
            return LLMResponse(
                text="Claim with invalid citation [Source 99].",
                model="mock-gemini-offline",
            )

        await answer_question_with_rag(
            {
                "question": "How many leave days?",
                "chunks": [{"id": 1, "text": RETRIEVAL_CORPUS[0]["text"]}],
                "topK": 1,
                "minScore": 0.2,
            },
            generate_fn=bad_cite_llm,
            embed_batch_fn=_mock_embed_batch,
        )
    except RagServiceError as exc:
        fabricated_rejected = exc.code == "INVALID_SOURCE_REFERENCE"
    cases.append({"id": "rag-fabricated-citation-rejected", "passed": fabricated_rejected})

    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "rag",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "citationValidityRate": accuracy(
            sum(1 for r in citation_reports if not r["hallucinatedCitation"] and r["groundingStatusCorrect"]),
            len(citation_reports),
        ),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_agent_offline() -> dict[str, Any]:
    async def mock_kb_ask(_kb: str, params: dict[str, Any], **_kw: Any) -> dict[str, Any]:
        return {
            "answer": "Carryover is capped at 8 days [Source 1].",
            "sources": [
                {
                    "id": 1,
                    "chunkId": "c-leave-1",
                    "chunkIndex": 0,
                    "documentId": "doc-a",
                    "filename": "doc_a_leave_policy.txt",
                    "score": 0.91,
                    "text": "Carryover is capped at 8 unused leave days.",
                    "cited": True,
                }
            ],
            "sourceReferences": ["[Source 1]"],
            "usedChunks": 1,
            "insufficientContext": False,
            "model": "mock-gemini-offline",
        }

    reg = create_default_tool_registry(kb_ask_fn=mock_kb_ask)
    step_num = 0

    async def mock_step(_contents, _decls, _sys) -> AgentModelStepResult:
        nonlocal step_num
        step_num += 1
        if step_num == 1:
            return AgentModelStepResult(
                model="mock-gemini-offline",
                text="",
                function_calls=(
                    AgentFunctionCall(
                        name="ask_knowledge_base",
                        args={"question": "What is carryover cap?"},
                    ),
                ),
            )
        return AgentModelStepResult(
            model="mock-gemini-offline",
            text="Unused leave carryover is capped at 8 days [Source 1].",
            function_calls=(),
        )

    async def verify_kb(kb_id: str, **_kw: Any) -> dict[str, Any]:
        return {"id": kb_id, "name": "HR Policy"}

    res = await run_agent(
        {"task": "Check carryover leave cap", "knowledgeBaseId": "11111111-1111-1111-1111-111111111111"},
        registry=reg,
        model_step_fn=mock_step,
        verify_kb_fn=verify_kb,
    )
    ok_kb_agent = (
        res["status"] == "completed"
        and res["totalToolCalls"] == 1
        and res["sourceReferences"] == ["[Source 1]"]
    )

    unknown_calls = 0

    async def mock_unknown_tool(_c, _d, _s) -> AgentModelStepResult:
        nonlocal unknown_calls
        unknown_calls += 1
        if unknown_calls == 1:
            return AgentModelStepResult(
                model="mock-gemini-offline",
                text="",
                function_calls=(AgentFunctionCall(name="drop_database", args={}),),
            )
        return AgentModelStepResult(
            model="mock-gemini-offline",
            text="Requested tool was rejected by registry; returning safely.",
            function_calls=(),
        )

    res_rejected = await run_agent(
        {"task": "Attempt disallowed tool gracefully"},
        registry=reg,
        model_step_fn=mock_unknown_tool,
    )
    ok_tool_guard = (
        res_rejected["status"] == "completed"
        and res_rejected["trace"][0]["status"] == "failed"
        and res_rejected["trace"][0]["error"]["code"] == "UNKNOWN_TOOL"
    )

    cases = [
        {"id": "agent-kb-tool-citation", "passed": ok_kb_agent},
        {"id": "agent-unknown-tool-rejected", "passed": ok_tool_guard},
    ]
    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "agent",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_agent_team_offline() -> dict[str, Any]:
    # 1. Handoff metadata length invariant verification (per-entry truncation)
    rendered_entry, meta_entry = _build_handoff_context(
        [
            {
                "agentId": "a1",
                "name": "Analyst",
                "role": "Extractor",
                "answer": "Revenue 10L " + ("X" * 950),
                "sourceReferences": [],
            }
        ],
        max_total_chars=3000,
        max_entry_chars=500,
    )
    handoff_invariant_ok = (
        rendered_entry is not None
        and meta_entry is not None
        and meta_entry["truncated"] is True
        and meta_entry["entryTruncated"] is True
        and meta_entry["aggregateTruncated"] is False
        and meta_entry["originalCharacters"] > meta_entry["handoffCharacters"]
    )

    # 2. Multi-agent NovaTech end-to-end mocked run
    async def mock_extract(params: dict[str, Any]) -> dict[str, Any]:
        return {
            "data": {"revenue": 10, "cost": 7, "onTimePercent": 92},
            "fields": params.get("fields", []),
            "model": "mock-gemini-offline",
        }

    async def mock_sum(params: dict[str, Any]) -> dict[str, Any]:
        return {
            "summary": "Delivery is 92% on-time with Rs 3L net margin.",
            "originalWords": 20,
            "summaryWords": 9,
            "reductionPercentage": 55,
            "model": "mock-gemini-offline",
        }

    reg = create_default_tool_registry(extract_fn=mock_extract, summarize_fn=mock_sum)

    async def mock_agent_runner(
        params: dict[str, Any],
        *,
        system_instruction: str | None = None,
        handoff_context: str | None = None,
        **_kwargs: Any,
    ) -> dict[str, Any]:
        sys_inst = system_instruction or ""
        handoff_ctx = handoff_context or ""
        if "Financial Analyst" in sys_inst or "Revenue & Cost Extractor" in sys_inst:
            return {
                "answer": "NovaTech generated 10L revenue against 7L expenses (3L profit).",
                "status": "completed",
                "model": "mock-gemini-offline",
                "stepsExecuted": 1,
                "totalToolCalls": 1,
                "sourceReferences": [],
                "sources": [],
                "trace": [],
                "durationMs": 5,
            }
        if "Operations Reviewer" in sys_inst:
            return {
                "answer": "On-time delivery is 92%, outperforming target SLAs.",
                "status": "completed",
                "model": "mock-gemini-offline",
                "stepsExecuted": 1,
                "totalToolCalls": 1,
                "sourceReferences": [],
                "sources": [],
                "trace": [],
                "durationMs": 5,
            }
        assert "10L revenue" in handoff_ctx
        return {
            "answer": "Executive Summary: NovaTech is profitable (+3L margin) at 92% on-time delivery.",
            "status": "completed",
            "model": "mock-gemini-offline",
            "stepsExecuted": 1,
            "totalToolCalls": 0,
            "sourceReferences": [],
            "sources": [],
            "trace": [],
            "durationMs": 4,
        }

    team_res = await run_agent_team(
        MULTI_AGENT_NOVATECH_TEAM,
        NOVATECH_REPORT_TEXT,
        registry=reg,
        agent_runner=mock_agent_runner,
    )
    team_ok = (
        team_res["status"] == "completed"
        and len(team_res["agentResults"]) == 3
        and team_res["agentResults"][1]["handoffMetadata"]["includedAgentIds"] == ["finance_analyst"]
        and team_res["agentResults"][2]["handoffMetadata"]["includedAgentIds"]
        == ["finance_analyst", "ops_reviewer"]
    )

    cases = [
        {"id": "team-handoff-original-vs-bounded-chars", "passed": handoff_invariant_ok},
        {"id": "team-novatech-sequential-orchestration", "passed": team_ok},
    ]
    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "agent_team",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_workflows_offline() -> dict[str, Any]:
    async def mock_extract(params: dict[str, Any]) -> dict[str, Any]:
        txt = params["text"]
        severity = 5 if "database outage" in txt.lower() else 2
        return {
            "data": {
                "customerName": "Acme Corp",
                "severity": severity,
                "summary": txt[:80],
                "productionImpact": severity >= 4,
            },
            "fields": params["fields"],
            "model": "mock-gemini-offline",
        }

    async def mock_sum(params: dict[str, Any]) -> dict[str, Any]:
        return {
            "summary": params["text"],
            "originalWords": 10,
            "summaryWords": 6,
            "reductionPercentage": 40,
            "model": "mock-gemini-offline",
        }

    reg = create_default_tool_registry(extract_fn=mock_extract, summarize_fn=mock_sum)

    urgent_res = await run_workflow(
        CUSTOMER_ESCALATION_WORKFLOW,
        {"ticketText": "Production database outage affecting checkout for Acme Corp!"},
        registry=reg,
    )
    urgent_ok = (
        urgent_res["status"] == "completed"
        and urgent_res["finalOutput"]["route"] == "urgent_escalation"
        and urgent_res["finalOutput"]["severity"] == 5
    )

    standard_res = await run_workflow(
        CUSTOMER_ESCALATION_WORKFLOW,
        {"ticketText": "Minor billing invoice PDF question for Acme Corp."},
        registry=reg,
    )
    standard_ok = (
        standard_res["status"] == "completed"
        and standard_res["finalOutput"]["route"] == "standard_queue"
        and standard_res["finalOutput"]["severity"] == 2
    )

    cycle_rejected = False
    try:
        validate_workflow(
            {
                "name": "Cyclic Flow",
                "entryNode": "n1",
                "nodes": [
                    {"id": "n1", "type": "input", "label": "Start", "config": {}},
                    {"id": "n2", "type": "output", "label": "End", "config": {"outputs": {"ok": "1"}}},
                ],
                "edges": [
                    {"source": "n1", "target": "n2"},
                    {"source": "n2", "target": "n1"},
                ],
            }
        )
    except WorkflowServiceError as exc:
        cycle_rejected = exc.status_code == 400
    cases = [
        {"id": "workflow-escalation-urgent-branch", "passed": urgent_ok},
        {"id": "workflow-escalation-standard-branch", "passed": standard_ok},
        {"id": "workflow-cycle-validation-rejected", "passed": cycle_rejected},
    ]
    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "workflows",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "branchAccuracy": accuracy(int(urgent_ok) + int(standard_ok), 2),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


async def evaluate_auth_security_offline() -> dict[str, Any]:
    eval_paths = [
        r.path
        for r in app.routes
        if isinstance(r, APIRoute) and "eval" in r.path.lower()
    ]
    no_eval_route_ok = len(eval_paths) == 0

    client = TestClient(app)
    unauth_llm = client.post("/api/llm/generate", json={"prompt": "test"})
    unauth_kb = client.get("/api/knowledge-bases")
    unauth_rejected_ok = unauth_llm.status_code == 401 and unauth_kb.status_code == 401

    limiter = AIConcurrencyLimiter()
    limiter.try_acquire("user-a", per_user_limit=2, global_limit=3)
    limiter.try_acquire("user-a", per_user_limit=2, global_limit=3)
    rejected_429 = False
    try:
        limiter.try_acquire("user-a", per_user_limit=2, global_limit=3)
    except ServiceError as exc:
        rejected_429 = exc.status_code == 429 and exc.code == "AI_CONCURRENCY_LIMIT"
    limiter.release("user-a")
    limiter.release("user-a")
    cleanup_ok = limiter.snapshot() == {"globalActive": 0, "activeUsers": 0, "perUserActive": {}}

    cases = [
        {"id": "security-no-unauthenticated-eval-endpoint", "passed": no_eval_route_ok},
        {"id": "security-unauthenticated-ai-kb-rejected", "passed": unauth_rejected_ok},
        {"id": "security-concurrency-cap-and-cleanup", "passed": rejected_429 and cleanup_ok},
    ]
    passed = sum(1 for c in cases if c["passed"])
    return {
        "capability": "auth_security",
        "mode": "offline",
        "totalCases": len(cases),
        "passedCases": passed,
        "failedCases": len(cases) - passed,
        "accuracy": accuracy(passed, len(cases)),
        "timeoutCount": 0,
        "errorCount": 0,
        "latency": compute_latency_summary([]),
        "cases": cases,
    }


OFFLINE_EVALUATORS = {
    "llm": evaluate_llm_offline,
    "prompts": evaluate_prompts_offline,
    "summarization": evaluate_summarization_offline,
    "extraction": evaluate_extraction_offline,
    "documents": evaluate_documents_offline,
    "embeddings": evaluate_embeddings_offline,
    "retrieval": evaluate_retrieval_offline,
    "rag": evaluate_rag_offline,
    "agent": evaluate_agent_offline,
    "agent_team": evaluate_agent_team_offline,
    "workflows": evaluate_workflows_offline,
    "auth_security": evaluate_auth_security_offline,
}


async def run_live_evaluation(
    capabilities: Sequence[str],
    *,
    max_live_requests: int = 12,
) -> dict[str, Any]:
    """Explicit opt-in live evaluation against configured Gemini provider within strict request budget."""
    cfg = get_settings()
    if not cfg.google_generative_ai_api_key:
        raise RuntimeError(
            "Live evaluation requires GOOGLE_GENERATIVE_AI_API_KEY in backend environment."
        )

    budget = LiveRequestBudget(max_requests=max(1, max_live_requests))
    sections: list[dict[str, Any]] = []
    all_latencies: list[float] = []

    if "documents" in capabilities:
        t0 = time.perf_counter()
        pdf_bytes = build_minimal_pdf_bytes("AgentFlow live PDF processing check for NovaTech.")
        pdf_res = process_document(
            DocumentInput(content=pdf_bytes, filename="live_eval.pdf", mime_type="application/pdf")
        )
        dt = (time.perf_counter() - t0) * 1000
        all_latencies.append(dt)
        ok = pdf_res["pageCount"] == 1 and "NovaTech" in pdf_res["text"]
        sections.append(
            {
                "capability": "documents",
                "mode": "live",
                "totalCases": 1,
                "passedCases": int(ok),
                "failedCases": int(not ok),
                "accuracy": accuracy(int(ok), 1),
                "timeoutCount": 0,
                "errorCount": 0,
                "latency": compute_latency_summary([dt]),
                "cases": [{"id": "live-pdf-extract", "passed": ok, "latencyMs": round(dt, 2)}],
            }
        )

    if "extraction" in capabilities and budget.try_consume(1):
        case = EXTRACTION_CASES[0]
        t0 = time.perf_counter()
        err_count = 0
        timeout_count = 0
        passed = 0
        f_acc = None
        try:
            res = await extract_data(
                {
                    "text": case["text"],
                    "fields": case["fields"],
                    "fieldTypes": case["fieldTypes"],
                }
            )
            dt = (time.perf_counter() - t0) * 1000
            all_latencies.append(dt)
            f_acc, _ = field_level_accuracy(case["expectedData"], res["data"])
            passed = int(f_acc is not None and f_acc >= 0.8)
        except ServiceError as exc:
            dt = (time.perf_counter() - t0) * 1000
            all_latencies.append(dt)
            err_count = 1
            if exc.status_code == 504:
                timeout_count = 1
        sections.append(
            {
                "capability": "extraction",
                "mode": "live",
                "totalCases": 1,
                "passedCases": passed,
                "failedCases": 1 - passed,
                "accuracy": accuracy(passed, 1),
                "meanFieldAccuracy": f_acc,
                "timeoutCount": timeout_count,
                "errorCount": err_count,
                "latency": compute_latency_summary([dt]),
                "cases": [
                    {
                        "id": "live-novatech-typed-extraction",
                        "passed": bool(passed),
                        "fieldAccuracy": f_acc,
                        "latencyMs": round(dt, 2),
                    }
                ],
            }
        )

    if "rag" in capabilities and budget.try_consume(3):
        case = RAG_CASES[0]
        chunks = [
            {
                "id": idx + 1,
                "text": item["text"],
                "metadata": {"docId": item["id"], "filename": item["filename"]},
            }
            for idx, item in enumerate(case["chunks"])
        ]
        t0 = time.perf_counter()
        err_count = 0
        timeout_count = 0
        passed = 0
        cite_stats: dict[str, Any] = {}
        try:
            res = await answer_question_with_rag(
                {"question": case["question"], "chunks": chunks, "topK": 3, "minScore": 0.4}
            )
            dt = (time.perf_counter() - t0) * 1000
            all_latencies.append(dt)
            cited = [int(s["id"]) for s in res["sources"] if s.get("cited")]
            valid = {int(s["id"]) for s in res["sources"]}
            cite_stats = citation_validity_metrics(
                cited_ids=cited,
                valid_ids=valid,
                expected_grounding=True,
                actual_insufficient=res["insufficientContext"],
            )
            facts_ok = all(f in res["answer"] for f in case["expectedFacts"])
            passed = int(
                not res["insufficientContext"]
                and not cite_stats["hallucinatedCitation"]
                and len(cited) >= 1
                and facts_ok
            )
        except ServiceError as exc:
            dt = (time.perf_counter() - t0) * 1000
            all_latencies.append(dt)
            err_count = 1
            if exc.status_code == 504:
                timeout_count = 1
        sections.append(
            {
                "capability": "rag",
                "mode": "live",
                "totalCases": 1,
                "passedCases": passed,
                "failedCases": 1 - passed,
                "accuracy": accuracy(passed, 1),
                "timeoutCount": timeout_count,
                "errorCount": err_count,
                "latency": compute_latency_summary([dt]),
                "cases": [{"id": "live-rag-multi-doc", "passed": bool(passed), **cite_stats}],
            }
        )

    if "workflows" in capabilities and budget.try_consume(2):
        t0 = time.perf_counter()
        err_count = 0
        timeout_count = 0
        passed = 0
        route_val = None
        try:
            wf_res = await run_workflow(
                CUSTOMER_ESCALATION_WORKFLOW,
                {"ticketText": "Customer Acme Corp reports severity 5 production outage causing complete downtime."},
            )
            dt = (time.perf_counter() - t0) * 1000
            all_latencies.append(dt)
            route_val = (wf_res.get("finalOutput") or {}).get("route")
            passed = int(wf_res["status"] == "completed" and route_val == "urgent_escalation")
        except ServiceError as exc:
            dt = (time.perf_counter() - t0) * 1000
            all_latencies.append(dt)
            err_count = 1
            if exc.status_code == 504:
                timeout_count = 1
        sections.append(
            {
                "capability": "workflows",
                "mode": "live",
                "totalCases": 1,
                "passedCases": passed,
                "failedCases": 1 - passed,
                "accuracy": accuracy(passed, 1),
                "timeoutCount": timeout_count,
                "errorCount": err_count,
                "latency": compute_latency_summary([dt]),
                "cases": [{"id": "live-escalation-workflow", "passed": bool(passed), "route": route_val}],
            }
        )

    return {
        "mode": "live",
        "liveBudget": {
            "maxRequests": budget.max_requests,
            "usedRequests": budget.used_requests,
        },
        "overallLatency": compute_latency_summary(all_latencies),
        "sections": sections,
    }


async def run_offline_evaluation(capabilities: Sequence[str]) -> dict[str, Any]:
    sections: list[dict[str, Any]] = []
    for cap in capabilities:
        fn = OFFLINE_EVALUATORS.get(cap)
        if fn is None:
            raise ValueError(f"Unsupported evaluation capability: {cap}")
        sections.append(await fn())
    return {
        "mode": "offline",
        "liveBudget": {"maxRequests": 0, "usedRequests": 0},
        "overallLatency": compute_latency_summary([]),
        "sections": sections,
    }
