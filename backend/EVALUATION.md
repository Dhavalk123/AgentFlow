# AgentFlow Evaluation Framework Guide

Last updated: **Module 14B** (`backend/eval/`)

---

## 1. Purpose & Architecture

AgentFlow includes a lightweight, native Python evaluation harness under `backend/eval/` that avoids external paid judge frameworks and keeps offline CI testing completely separate from live Gemini requests:

- [datasets.py](file:///c:/Users/dhaval%20koriya/AgentFlow/backend/eval/datasets.py) — Versioned synthetic non-production test datasets (`DATASET_VERSION = "1.1.0"`), including minimal extractable PDF generators, NovaTech typed extraction cases, Document A/B/C semantic retrieval and multi-source RAG corpora, Customer Escalation Triage conditional workflows, and Multi-Agent NovaTech teams.
- [metrics.py](file:///c:/Users/dhaval%20koriya/AgentFlow/backend/eval/metrics.py) — Deterministic metric calculations: `accuracy`, `field_level_accuracy` (strict boolean vs integer distinction, float tolerance, missing nulls), `precision_at_k`, `recall_at_k`, `reciprocal_rank`, `mean_reciprocal_rank`, `citation_validity_metrics`, and `compute_latency_summary` (reporting `"status": "unavailable"` and `None` percentiles when no real timings exist).
- [evaluators.py](file:///c:/Users/dhaval%20koriya/AgentFlow/backend/eval/evaluators.py) — Offline evaluators using deterministic mocks (`mock-gemini-offline`) and opt-in live evaluators enforcing `LiveRequestBudget`.
- [runner.py](file:///c:/Users/dhaval%20koriya/AgentFlow/backend/eval/runner.py) — Reusable async `run_evaluation(...)` entrypoint and CLI producing terminal output plus JSON/Markdown artifacts in `backend/eval/reports/`.

---

## 2. Running Evaluations

### Offline Mode (Zero API Calls, CI-Safe)

```powershell
cd backend
.\.venv\Scripts\python.exe -m eval.runner --mode offline
```

Optional capability filtering:

```powershell
.\.venv\Scripts\python.exe -m eval.runner --mode offline --capability extraction,retrieval,rag,workflows
```

Supported capabilities (`EVAL_CAPABILITIES`):
`llm`, `prompts`, `summarization`, `extraction`, `documents`, `embeddings`, `retrieval`, `rag`, `agent`, `agent_team`, `workflows`, `auth_security`.

- `embeddings` offline checks verify batch vector counts, vector dimensionality parity, finite-value rejection (`NaN`/`inf`), empty/overlength input validation, zero-magnitude vector rejection, and deterministic cosine similarity / dot product ranking.

### Live Mode (Explicit Opt-In, Bounded Request Budget)

Requires `GOOGLE_GENERATIVE_AI_API_KEY` configured in `backend/.env` or environment:

```powershell
cd backend
.\.venv\Scripts\python.exe -m eval.runner --mode live --capability documents,extraction,rag,workflows --max-live-requests 8
```

Live mode exercises real PDF parsing and live Gemini calls under `--max-live-requests` without ever auto-running during default `pytest`.

### Result Interpretation Boundaries

- **Offline results vs Live AI quality**: Offline mode (`mock-gemini-offline`) deterministically verifies schemas, type enforcement, citation validation, retrieval math (`Precision@K`, `Recall@K`, `MRR`), security boundaries, and branching logic; it does **not** measure live Gemini reasoning quality.
- **Latency interpretation**: Latency metrics in offline mode are reported strictly as `"status": "unavailable"`. In controlled live smoke runs (e.g., `n=4`), reported `avg`/`median`/`p95` values reflect only those observed calls and **must not** be treated as a production performance benchmark (`n < 20`).

---

## 3. Security Isolation

- No evaluation runner, trigger, or dataset loader is mounted as a public or authenticated HTTP endpoint in `app.routes`.
- `auth_security` offline checks explicitly verify both unauthenticated `/api/*` rejection and the absence of exposed `/eval` API routes.
- All fixtures use synthetic non-secret text (`build_minimal_pdf_bytes`, `NOVATECH_REPORT_TEXT`, `RETRIEVAL_CORPUS`).
