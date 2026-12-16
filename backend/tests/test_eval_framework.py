from pathlib import Path
import json
import pytest
from app.ai_core.document_service import DocumentInput, process_document
from app.engine.validator import validate_workflow
from eval.datasets import (
    CUSTOMER_ESCALATION_WORKFLOW,
    DATASET_VERSION,
    EVAL_CAPABILITIES,
    EXTRACTION_CASES,
    build_minimal_pdf_bytes,
)
from eval.evaluators import LiveRequestBudget
from eval.metrics import (
    accuracy,
    citation_validity_metrics,
    compute_latency_summary,
    field_level_accuracy,
    mean_reciprocal_rank,
    precision_at_k,
    recall_at_k,
)
from eval.runner import format_markdown_report, run_evaluation


def test_eval_metrics_accuracy_retrieval_citations_and_latency() -> None:
    assert accuracy(3, 4) == 0.75
    assert accuracy(0, 0) is None

    f_acc, per_field = field_level_accuracy(
        {"companyName": "NovaTech Systems", "revenue": 10, "profitable": True, "notes": None},
        {"companyName": " novatech systems ", "revenue": 10.0, "profitable": True, "notes": None},
    )
    assert f_acc == 1.0
    assert all(per_field.values()) is True

    # Ensure boolean vs integer never cross-matches
    bad_acc, bad_map = field_level_accuracy({"ok": True}, {"ok": 1})
    assert bad_acc == 0.0
    assert bad_map == {"ok": False}

    assert precision_at_k(["d2", "d1"], {"d1"}, 1) == 0.0
    assert recall_at_k(["d2", "d1"], {"d1"}, 2) == 1.0
    assert mean_reciprocal_rank([(["d2", "d1"], {"d1"}), (["d1"], {"d1"})]) == 0.75

    cite_ok = citation_validity_metrics(
        cited_ids=[1, 2], valid_ids={1, 2, 3}, expected_grounding=True, actual_insufficient=False
    )
    assert cite_ok["hallucinatedCitation"] is False
    assert cite_ok["groundingStatusCorrect"] is True

    unmeasured = compute_latency_summary([])
    assert unmeasured["status"] == "unavailable"
    assert unmeasured["avgMs"] is None
    assert unmeasured["p95Ms"] is None

    measured = compute_latency_summary([100.0, 200.0, 300.0, 400.0, 500.0])
    assert measured["status"] == "measured"
    assert measured["avgMs"] == 300.0
    assert measured["medianMs"] == 300.0
    assert measured["p95Ms"] == 500.0


def test_eval_datasets_and_pdf_fixture_validity() -> None:
    assert DATASET_VERSION
    assert {"embeddings", "retrieval", "rag", "workflows"}.issubset(set(EVAL_CAPABILITIES))
    pdf_bytes = build_minimal_pdf_bytes("NovaTech synthetic test text")
    parsed = process_document(
        DocumentInput(content=pdf_bytes, filename="fixture.pdf", mime_type="application/pdf")
    )
    assert parsed["pageCount"] == 1
    assert "NovaTech synthetic test text" in parsed["text"]

    validation = validate_workflow(CUSTOMER_ESCALATION_WORKFLOW)
    assert validation.valid is True
    assert validation.node_count == 7
    assert EXTRACTION_CASES[0]["fieldTypes"]["revenueInrLakhs"] == "number"


@pytest.mark.anyio
async def test_offline_evaluation_runner_generates_zero_budget_reports(tmp_path: Path) -> None:
    report = await run_evaluation(mode="offline", output_dir=tmp_path)
    assert report["mode"] == "offline"
    assert report["liveBudget"]["usedRequests"] == 0
    assert report["summary"]["failedCases"] == 0
    assert report["summary"]["passRate"] == 1.0
    assert report["overallLatency"]["status"] == "unavailable"
    assert report["overallLatency"]["avgMs"] is None

    json_file = tmp_path / "eval_offline_latest.json"
    md_file = tmp_path / "eval_offline_latest.md"
    assert json_file.exists()
    assert md_file.exists()
    loaded = json.loads(json_file.read_text(encoding="utf-8"))
    assert loaded["summary"]["totalCases"] == report["summary"]["totalCases"]
    assert "AgentFlow Evaluation Report" in format_markdown_report(report)


@pytest.mark.anyio
async def test_live_evaluation_requires_api_key_and_budget_caps(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GOOGLE_GENERATIVE_AI_API_KEY", "")
    with pytest.raises(RuntimeError, match="GOOGLE_GENERATIVE_AI_API_KEY"):
        await run_evaluation(mode="live", capabilities=["extraction"], max_live_requests=2)

    budget = LiveRequestBudget(max_requests=2)
    assert budget.try_consume(1) is True
    assert budget.try_consume(1) is True
    assert budget.try_consume(1) is False
