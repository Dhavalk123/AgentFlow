# AgentFlow — Module 14 Readiness Checklist (Pre-Production Hardening & Backlog)

Last updated: **Module 14A Completed** (`Authentication, Authorization, Multi-User Isolation & Security Hardening`)

---

## 1. Security Blockers — Resolved in Module 14A

- **Authentication & Authorization (`users`, `refresh_sessions`) — RESOLVED**:
  - Added first-party authentication (`/api/auth/register`, `/login`, `/refresh`, `/logout`, `/me`) with Argon2id hashing, short-lived `HS256` Bearer JWTs (stored strictly in frontend memory), rotating SHA-256-hashed `HttpOnly` refresh cookies (`Path=/api/auth`) with replay family revocation, and double-submit `agentflow_csrf` / `X-CSRF-Token` + `Origin` validation.
  - Enforced server-side `user_id` ownership across `knowledge_bases`, `documents`, `document_chunks` (including pgvector similarity search), single/team agents, workflows (blocking dynamic `knowledgeBaseId`/`userId` overrides), persistent `workflow_runs`/`workflow_run_steps`, and unified `/api/executions` & `/api/executions/stats`.
  - Unowned legacy rows (`user_id IS NULL`) remain preserved in PostgreSQL and hidden/404 for ordinary users; CLI-only `python -m app.db.assign_legacy_owner` handles administrative assignment.
- **Rate Limiting — RESOLVED (Single-Process Scope)**:
  - Implemented per-IP sliding-window rate limiting on auth mutation endpoints and per-user AI rate limiting on Gemini/KB-AI/agent/workflow-execution routes (`429 RATE_LIMITED` + `Retry-After`).
- **CORS, Hosts & Transport Hardening — RESOLVED**:
  - Replaced permissive `allow_methods=["*"]` / `allow_headers=["*"]` with explicit methods/headers (`Authorization`, `Content-Type`, `X-CSRF-Token`), explicit `CORS_ORIGINS` (disallowing `*`), `TrustedHostMiddleware` (`ALLOWED_HOSTS`), `TRUST_PROXY_HEADERS` opt-in guard, 2 MB JSON request-size guard (`413 PAYLOAD_TOO_LARGE`), security response headers, production fail-closed validation (`validate_security_settings`), and `EXPOSE_DOCS` control.

---

## 2. Correctness & Integration Items Remaining

- **Multi-Agent Handoff `truncated` Flag Heuristic (`POST /api/agent-teams/run`)**:
  - Backend sets `handoff.truncated = true` if any single prior agent's answer exceeds 900 raw characters, even when the combined formatted handoff stays within the 3,000-character aggregate budget. Frontend surfaces this transparently via `AgentTeams` handoff warnings.
- **Run Monitor Reload Loses Visual DAG Overlay (`GET /api/workflows/runs/{runId}`)**:
  - `workflow_runs` stores the definition snapshot in PostgreSQL, but `GET /api/workflows/runs/{runId}` does not expose a sanitized `workflowDefinition` in its response schema. Reloading `/workflows/runs/:runId` after session state clears falls back cleanly to the ordered step trace timeline instead of interactive DAG node status inspection.
- **Chunking (`<= 2,000` chunks) vs Retrieval/RAG (`<= 50` chunks) Ceiling Mismatch**:
  - `POST /api/documents/chunk` permits generating up to `2,000` chunks per call, whereas `POST /api/retrieval/search` and `POST /api/rag/ask` reject requests whose chunk count exceeds `50`.
- **Execution Statistics Time Series Gap (`GET /api/executions/stats`)**:
  - Backend returns aggregate counts by type/status and average latency, but no bucketed daily/hourly time-series data for trend charts.

---

## 3. Reliability & Operational Hardening (Module 14B+ Candidates)

- **Distributed Rate Limiting (Redis / Shared Store)**:
  - Current `SlidingWindowRateLimiter` stores state in Python process memory (`SECURITY.md` documents single-worker boundary). Multi-worker/multi-instance deployments should back rate limiting with Redis.
- **Account Management UI, Email Verification & Password Reset**:
  - Self-service password change, account disablement UI, email verification tokens, and forgot-password recovery require transactional email delivery and were intentionally omitted rather than stubbed.
- **Readiness vs Liveness Probes (`GET /api/health`)**:
  - `/api/health` checks FastAPI HTTP reachability only. Adding a DB connectivity readiness probe (`SELECT 1`) remains helpful for load balancers.
- **Multi-Worker Background Queue & Crash Recovery (`workflow_run_manager`)**:
  - Background workflow execution uses an in-process asyncio manager (`max_concurrent=2`, `max_pending=20`); startup recovery (`recover_interrupted_runs`) reconciles interrupted rows cleanly for single-process runs.
- **Vector Index Scaling for Larger Knowledge Bases**:
  - Persistent KB semantic search uses exact `<=>` cosine distance on `vector(3072)`. Evaluate `halfvec` / reduced dimensions + HNSW index if chunk counts outgrow exact-scan budgets.

---

## 4. Optional Product & UX Enhancements

- **Persistent Server-Side Workflow & Agent Team CRUD**:
  - Saved custom workflow and agent team presets are stored in browser `localStorage` (now namespaced per authenticated `user.id` as a convenience store); database-backed CRUD would enable cross-device sync and sharing.
- **KB Chunk Browser & Original Document Metadata Download**
- **LLM Parameter Overrides & Streaming (SSE / WebSocket)**
- **Rename / Patch Knowledge Base (`PATCH /api/knowledge-bases/{id}`)**
- **Prompt Template Authoring CRUD**
