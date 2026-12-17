# AgentFlow — Module 14 Readiness Checklist (Pre-Production Hardening & Backlog)

Last updated: **Module 14B.2 Implementation Complete (Manual Verification & Post-Edit Check Pending)**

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

## 2. Correctness & Reliability Items Resolved in Module 14B

- **Multi-Agent Handoff Metadata Accuracy (`POST /api/agent-teams/run`) — RESOLVED**:
  - `_build_handoff_context` (`backend/app/ai_core/agent_team_service.py`) now preserves true pre-entry `originalCharacters`, intermediate `entryBoundedCharacters`, final `handoffCharacters`, `entryTruncated`, and `aggregateTruncated` flags (`AgentTeamHandoffMetadataSchema`), eliminating equal-length reporting when per-entry truncation triggers without aggregate overflow. Updated `MultiAgentTeamsTab.tsx` removes the temporary workaround explanation.
- **Concurrent AI Execution Protection (`backend/app/auth/concurrency.py`) — RESOLVED (Single-Process Scope)**:
  - Added fail-fast per-user (`MAX_CONCURRENT_AI_PER_USER=3`) and global (`MAX_CONCURRENT_AI_GLOBAL=8`) active execution caps via `AIConcurrencyLimiter` on all expensive top-level AI/document routes, returning `429 AI_CONCURRENCY_LIMIT` / `429 SYSTEM_CONCURRENCY_LIMIT` with `Retry-After` and guaranteed `finally:` slot cleanup on error, timeout, or cancellation without blocking nested internal tool calls.
- **Streaming Chunked Multipart Upload Cap (`backend/app/main.py`, `upload.py`) — RESOLVED**:
  - Added `MAX_MULTIPART_BODY_BYTES` (`5 MB + 256 KB`) ASGI receive byte counting in `_SecurityHeadersAndBodyLimitMiddleware` and tightened non-file `max_part_size` (`64 KB`) so chunked uploads without `Content-Length` fail fast with `413 FILE_TOO_LARGE`.
- **Lightweight Offline + Opt-In Live Evaluation Framework (`backend/eval/`) — RESOLVED**:
  - Added reusable `backend/eval/` datasets, deterministic metrics (`accuracy`, `field_level_accuracy`, `Precision@K`, `Recall@K`, `MRR`, citation validity, latency summary), CLI runner (`python -m eval.runner --mode offline|live`), and `backend/EVALUATION.md` with zero unauthenticated eval endpoints exposed.
- **Beginner-Accessible UI, Contextual Help & Self-Service Education (Module 14B.1) — RESOLVED**:
  - Added centralized `helpRegistry.ts` (`115` topics across `8` categories), accessible portal `InfoHelp` popover (`138` active UI attachment points), searchable offline `/guide` page (`GuidePage.tsx`) linked from navigation & popovers, and `12`-category plain-language error guidance (`describeFriendlyBackendError` + `FriendlyErrorCard`) preserving 100% of technical capabilities and accurate disclaimers (cosine similarity vs factual probability, browser `localStorage` presets, client `Stop Waiting` vs server `/cancel`).
- **Connected User Journeys, Responsive Workflow Studio & Cross-Route Draft Protection (Module 14B.2) — IMPLEMENTED (FINAL VERIFICATION PENDING)**:
  - Implemented `UX-01` through `UX-13`: container-width-aware Workflow Studio layout (`three-col` `>= 1060px` / `two-row` / `stacked`), accessible labels and safe overlap max bounds (`getValidMaxOverlap`), outcome-first `WorkflowRunDetailPage` section ordering, validation error focus jumping, confirmed-empty FTUE dashboard onboarding (`userPreferences.ts`), validated `?kbId=` URL prefill links from Knowledge Bases, Agent/Team `"Use in Workflow"` starter transfers (`workflowTransferStore.ts`), user-scoped `sessionStorage` unsaved workflow draft persistence across route navigation with replacement confirmation and logout/reset cleanup, collapsible `MultiAgentTeamsTab` templates and member cards, Workbench `Playground`/`Summarize`/`Extract` non-auto-executing transfers, deduplicated `InfoHelp` badges, and standardized UI terminology.
  - **Pending Manual Verification & Post-Edit Checks**: Re-run offline TypeScript/Vitest/build checks after the cross-route workflow draft persistence and regression-test additions, complete live multi-viewport Chrome verification across remaining breakpoints/pages (`1030×800` collapsed sidebar, `700×800`, `390×844` mobile, `/workbench`, `/executions`, `/guide`, unsaved draft replacement across routes, and sign-out), and remove the disposable browser-verification user (`uxbatch2verify1612@example.com`) from Neon PostgreSQL.

---

## 3. Remaining Known Limitations & Integration Notes

- **Run Monitor Reload Loses Visual DAG Overlay (`GET /api/workflows/runs/{runId}`)**:
  - `workflow_runs` stores the definition snapshot in PostgreSQL, but `GET /api/workflows/runs/{runId}` does not expose a sanitized `workflowDefinition` in its response schema. Reloading `/workflows/runs/:runId` after session state clears falls back cleanly to the ordered step trace timeline instead of interactive DAG node status inspection.
- **Chunking (`<= 2,000` chunks) vs Retrieval/RAG (`<= 50` chunks) Ceiling Mismatch**:
  - `POST /api/documents/chunk` permits generating up to `2,000` chunks per call, whereas `POST /api/retrieval/search` and `POST /api/rag/ask` reject requests whose chunk count exceeds `50`.
- **Execution Statistics Time Series Gap (`GET /api/executions/stats`)**:
  - Backend returns aggregate counts by type/status and average latency, but no bucketed daily/hourly time-series data for trend charts.

---

## 4. Module 14C — Production Deployment Readiness Checklist & Remaining Blockers

### Explicit Public Deployment Blockers

Before opening AgentFlow to untrusted public internet traffic, address these remaining blockers:

1. **Open Public Registration Sharing One Gemini API Key**: `POST /api/auth/register` is open (IP rate-limited at `15/min`), and all authenticated users share one backend `GOOGLE_GENERATIVE_AI_API_KEY`. Deploy with **controlled demo access** first (proxy/network gate on `/api/auth/register` or pre-seeded demo accounts + strict Google AI Studio billing/quota caps).
2. **Single-Process In-Memory Limiters & Queue (`workers=1` Constraint)**: `SlidingWindowRateLimiter`, `AIConcurrencyLimiter`, and `WorkflowRunManager` operate in local process memory. Running `uvicorn --workers > 1` without Redis/shared storage multiplies effective rate and concurrency limits per worker.
3. **Production TLS & Environment Hardening**: Ensure HTTPS termination with `APP_ENV=production`, strong `JWT_SECRET` (`>= 32` chars), `COOKIE_SECURE=true`, explicit `https://` `CORS_ORIGINS`, explicit `ALLOWED_HOSTS`, and `EXPOSE_DOCS=false` (enforced fail-closed by `validate_security_settings`).
4. **Database Readiness Check Absence**: `GET /api/health` confirms HTTP liveness only without verifying PostgreSQL (`SELECT 1`); orchestrators needing DB readiness gates must account for this or wait for a `/api/health/ready` endpoint.
5. **Stateless Pre-Expiry Logout Window (`<= 15` min)**: Voluntary logout clears cookies and revokes the refresh session in PostgreSQL, while any already-issued JWT remains cryptographically valid until `ACCESS_TOKEN_EXPIRE_MINUTES` expires (`15` min default; disabled accounts are still rejected immediately via DB status checks).

### Deployment Verification Steps

- [ ] Set `APP_ENV=production`, cryptographically strong `JWT_SECRET` (`>= 32` chars), `EXPOSE_DOCS=false`, `COOKIE_SECURE=true`, explicit HTTPS `CORS_ORIGINS`, explicit `ALLOWED_HOSTS`, and HTTPS proxy configuration (`TRUST_PROXY_HEADERS` / `TRUSTED_PROXY_IPS`).
- [ ] Enforce controlled demo signup / quota protection around `POST /api/auth/register` and configure Google AI Studio quota/spend alerts.
- [ ] Apply database migrations `001`–`005` cleanly (`python -m app.db.migrate`) against production Neon PostgreSQL (`sslmode=require`) and assign any legacy unowned rows (`python -m app.db.assign_legacy_owner`).
- [ ] Confirm single-process deployment limits (`workers=1` Uvicorn process unless upgrading `SlidingWindowRateLimiter`, `AIConcurrencyLimiter`, and `WorkflowRunManager` to Redis/external queue) and set `CONCURRENCY_LIMIT_ENABLED=true`, `MAX_CONCURRENT_AI_PER_USER`, `MAX_CONCURRENT_AI_GLOBAL` appropriately.
- [ ] Verify automated backups, log redaction, and monitoring across PostgreSQL (`users`, `refresh_sessions`, `knowledge_bases`, `documents`, `document_chunks`, `workflow_runs`, `execution_records`).

---

## 5. Optional Future Enhancements (Post-Module 14)

- **Distributed Coordination (Redis)**: Cross-worker rate limiting, concurrency slots, and multi-worker background job queue.
- **Account Management UI, Email Verification & Password Reset**
- **Persistent Server-Side Workflow & Agent Team CRUD**
- **Readiness Probe (`GET /api/health/ready`), Vector Index Scaling (`halfvec`/HNSW), KB Chunk Browser, SSE Streaming, KB Rename (`PATCH`) & Prompt Template CRUD**
