# AgentFlow — Module 14 Readiness Checklist (Pre-Production Hardening & Backlog)

This checklist documents verified gaps, security prerequisites, reliability constraints, and optional platform enhancements identified across Modules 1–13F. **No backend changes were made during Module 13F.**

---

## 1. Security Blockers Before Public / Multi-User Deployment

- **Authentication & Authorization (RBAC / Multi-Tenancy)**:
  - All 36 canonical API routes execute in single-workspace mode with no user authentication, session/JWT verification, API keys, or tenant scoping.
  - Knowledge bases, uploaded documents, workflow runs, and execution history are globally readable/deletable by any caller able to reach the API.
- **Per-Client & Per-Tenant Rate Limiting / Quota Guardrails**:
  - No API rate limiting exists on Gemini-backed endpoints (`/api/llm/generate`, `/api/summarize`, `/api/extract`, `/api/embeddings/generate`, `/api/retrieval/search`, `/api/rag/ask`, `/api/agents/run`, `/api/agent-teams/run`, `/api/workflows/run`, `/api/workflows/runs`, `/api/knowledge-bases/{id}/documents|search|ask`), allowing unauthenticated callers to exhaust Gemini quotas and PostgreSQL capacity.
- **CORS Hardening**:
  - `CORSMiddleware` currently uses `allow_origins=[settings.cors_origin]` with `allow_credentials=True`, `allow_methods=["*"]`, `allow_headers=["*"]`; production deployment requires explicit origin allowlists aligned with cookie/bearer auth decisions and strict reverse-proxy headers.
- **Audit Logging & Tenant Data Governance**:
  - Need actor attribution (`createdBy`, `tenantId`) on `knowledge_bases`, `workflow_runs`, and `executions`, plus configurable retention/redaction policies for `inputMetadata` / `outputPreview`.

## 2. Correctness & Integration Defects Observed During Modules 13A–13F

- **Multi-Agent Handoff `truncated` Flag Heuristic (`POST /api/agent-teams/run`)**:
  - Backend sets `handoff.truncated = true` if any single prior agent's answer exceeds 900 raw characters, even when the combined formatted handoff stays within the 3,000-character aggregate budget. Frontend surfaces this transparently via `AgentTeams` handoff warnings; backend should distinguish per-agent excerpting vs overall handoff truncation or align thresholds cleanly.
- **Run Monitor Reload Loses Visual DAG Overlay (`GET /api/workflows/runs/{runId}`)**:
  - `workflow_runs` stores the definition snapshot in PostgreSQL, but `GET /api/workflows/runs/{runId}` does not expose a sanitized `workflowDefinition` in its response schema. Reloading `/workflows/runs/:runId` after session state clears falls back cleanly to the ordered step trace timeline instead of interactive DAG node status inspection.
- **Chunking (`<= 2,000` chunks) vs Retrieval/RAG (`<= 50` chunks) Ceiling Mismatch**:
  - `POST /api/documents/chunk` permits generating up to `2,000` chunks per call, whereas `POST /api/retrieval/search` and `POST /api/rag/ask` reject requests whose chunk count exceeds `50`. The Workbench UI prevents invalid transfers up front with an explicit error/warning, but users with medium/large pasted texts must either adjust larger chunk sizes or ingest into a Persistent Knowledge Base.
- **Execution Statistics Time Series Gap (`GET /api/executions/stats`)**:
  - Backend returns aggregate counts by type/status and average latency, but no bucketed daily/hourly time-series data for trend charts.

## 3. Reliability & Operational Hardening

- **Readiness vs Liveness Probes (`GET /api/health`)**:
  - `/api/health` only checks FastAPI HTTP process reachability. Adding an internal/readiness check covering Neon PostgreSQL connectivity (`SELECT 1` via pool) and worker queue health would make health telemetry actionable without triggering paid Gemini calls.
- **Multi-Worker Background Queue & Crash Recovery (`workflow_run_manager`)**:
  - Background workflow execution uses an in-process asyncio manager (`max_concurrent=2`, `max_pending=20`). Running multiple Uvicorn workers or experiencing an ungraceful process termination leaves queued/running DB rows stranded unless startup recovery reconciles orphaned `running`/`queued` rows or execution is moved to a durable worker queue.
- **Vector Index Scaling for Larger Knowledge Bases**:
  - Persistent KB semantic search uses exact `<=>` cosine distance on `vector(3072)`. If KB chunk volume outgrows exact-scan latency budgets, evaluate `halfvec` / reduced dimensionality (`1536`/`768`) + HNSW index migration (per Phase 10.5D evaluation).
- **Document Upload Timeout Calibration**:
  - Frontend `documentsApi.process` uses standard 30s timeout (`API_TIMEOUTS.standardMs`) for standalone upload/chunking, while KB ingestion uses `API_TIMEOUTS.longRunningMs`. Very slow PDF parsing edge cases could benefit from explicit long-running timeout alignment.

## 4. Optional Product & UX Enhancements

- **Persistent Server-Side Workflow & Agent Team CRUD**:
  - Currently both workflows and agent teams use 3 read-only built-in templates from FastAPI plus browser `localStorage` device-local presets; database-backed save/versioning/sharing would unlock cross-device team collaboration.
- **KB Chunk Browser & Original Document Metadata Download**:
  - Backend lacks endpoints to inspect individual stored chunks of an ingested KB document or export processed text directly from `/knowledge-bases/:id`.
- **LLM Parameter Overrides & Streaming (SSE / WebSocket)**:
  - Adding optional server-validated `model`, `temperature`, `maxOutputTokens`, and streaming tokens would enrich both AI Playground and live Agent/Workflow execution trace streaming.
- **Rename / Patch Knowledge Base (`PATCH /api/knowledge-bases/{id}`)**:
  - Currently KBs must be deleted and recreated to rename or update descriptions.
- **Prompt Template Authoring CRUD**:
  - Allowing workspace-saved custom templates alongside the 3 built-in templates (`general`, `summarization`, `extraction`).
