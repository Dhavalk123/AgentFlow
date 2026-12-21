# AgentFlow — Module 14 Readiness Checklist (Pre-Production Hardening & Backlog)

Last updated: **Module 14B Final Product Maturity Batch (Post-Edit Verification Pending)**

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
- **Final Product Completion Polish (Module 14B Consolidated — Verification Pending)**:
  - **Workflow Studio & Execution Monitor**: Streamlined Studio Command Bar with progressive disclosure for workflow description and advanced step settings (`Step ID` / `Retry Policy`), collapsible desktop `Step Settings` panel, semantic pastel node cards (`WorkflowFlowNode.tsx`), taller canvas with interaction hints, unified Run Monitor telemetry bento card, visual timeline rail, lazy-loaded `@xyflow/react` graph overlay in `WorkflowRunDetailPage.tsx`, partial-execution indicators, and raw JSON inspection.
  - **Minimal Help Center & Navigation**: Redesigned `/guide` landing page (prominent search, side-by-side `Get Started` & `Fix a Problem`, collapsed section-grouped `Browse All Guides`, workbench link, dedicated `?topic=` & `?section=` views with `"Back to Help"`), moved `Help` to `Sidebar`/`MobileDrawer` footers, contextual `TopHeader` `Guide` routing including nested routes, and source-verified troubleshooting entries (`WORKFLOW_QUEUE_FULL`, `DATABASE_UNAVAILABLE`, `404` isolation, exact `30s`/`60s`/`180s` deadlines).
  - **Activity History, Auth & Performance**: Refined `ExecutionsPage.tsx` bento summary strip, `lg+` table breakpoints, and `ExecutionDetailDrawer` raw JSON viewer; polished `AuthLayout.tsx`, `LoginPage.tsx`, and `RegisterPage.tsx` password toggles; lazy-loaded `OverviewPage`, `LoginPage`, `RegisterPage`, `NotFoundPage`, and `WorkflowCanvas` cleanly.
  - **Pending Manual Verification & Post-Edit Checks**: Execute `npm run test`, `npm run build` (`tsc -b && vite build`), and manual multi-viewport Chrome checks across the updated screens.

---

## 3. Final Maturity Enhancements & Remaining Limitations

- **Account-Saved Definitions (`006_saved_definitions.sql` — Verification Pending)**:
  - Added PostgreSQL `saved_workflows` and `saved_agent_teams` tables (`user_id` FK `ON DELETE CASCADE`, `knowledge_base_id` FK `ON DELETE SET NULL`, `50` items/user cap, `128 KB` definition size limit) and authenticated CRUD routes (`/api/workflows/saved*`, `/api/agent-teams/saved*`).
  - Updating or deleting a saved workflow or team never alters immutable `workflow_runs` or `execution_records`. Local browser presets (`localStorage`) remain supported with explicit non-destructive `Import to Account`.
- **Historical Graph Reconstruction & Open in Studio (`GET /api/workflows/runs/{runId}` — Resolved)**:
  - Owner-scoped run details now expose sanitized `workflowDefinition` snapshots (`None` gracefully for malformed/legacy rows), letting `WorkflowRunDetailPage` reconstruct the read-only execution DAG on browser reload and copy the definition into Workflow Studio (`?from=history`) with dirty-draft protection and no auto-execution.
- **Controlled Deployment Registration (`REGISTRATION_MODE`)**:
  - Defaults to `open` in development and `closed` in `production`, supports `invite_only` (`REGISTRATION_INVITE_CODE >= 16 chars` in production, `hmac.compare_digest` check, public `GET /api/auth/registration-policy`), and rejects unopted `REGISTRATION_MODE=open` in production via `validate_security_settings`.
- **Chunking (`<= 2,000` chunks) vs Retrieval/RAG (`<= 50` chunks) Ceiling Mismatch**:
  - `POST /api/documents/chunk` permits generating up to `2,000` chunks per call, whereas `POST /api/retrieval/search` and `POST /api/rag/ask` reject requests whose chunk count exceeds `50`.
- **Execution Statistics Time Series Gap (`GET /api/executions/stats`)**:
  - Backend returns aggregate counts by type/status and average latency, but no bucketed daily/hourly time-series data for trend charts.

---

## 4. Module 14C — Production Deployment Readiness Checklist & Remaining Blockers

### Explicit Public Deployment Blockers

Before opening AgentFlow to untrusted public internet traffic, address these remaining blockers:

1. **Shared Key & Registration Policy (`REGISTRATION_MODE`)**: All authenticated accounts share one backend `GOOGLE_GENERATIVE_AI_API_KEY`. Production defaults safely to `REGISTRATION_MODE=closed`; use `REGISTRATION_MODE=invite_only` with `REGISTRATION_INVITE_CODE` (>= 16 chars) for controlled multi-user pilot deployments.
2. **Single-Process In-Memory Limiters & Queue (`workers=1` Constraint)**: `SlidingWindowRateLimiter`, `AIConcurrencyLimiter`, and `WorkflowRunManager` operate in local process memory. Running `uvicorn --workers > 1` without Redis/shared storage multiplies effective rate and concurrency limits per worker.
3. **Production TLS & Environment Hardening**: Ensure HTTPS termination with `APP_ENV=production`, strong `JWT_SECRET` (`>= 32` chars), `COOKIE_SECURE=true`, explicit `https://` `CORS_ORIGINS`, explicit `ALLOWED_HOSTS`, and `EXPOSE_DOCS=false` (enforced fail-closed by `validate_security_settings`).
4. **Database Readiness Check Absence**: `GET /api/health` confirms HTTP liveness only without verifying PostgreSQL (`SELECT 1`); orchestrators needing DB readiness gates must account for this or wait for a `/api/health/ready` endpoint.
5. **Stateless Pre-Expiry Logout Window (`<= 15` min)**: Voluntary logout clears cookies and revokes the refresh session in PostgreSQL, while any already-issued JWT remains cryptographically valid until `ACCESS_TOKEN_EXPIRE_MINUTES` expires (`15` min default; disabled accounts are still rejected immediately via DB status checks).

### Deployment Verification Steps

- [ ] Set `APP_ENV=production`, cryptographically strong `JWT_SECRET` (`>= 32` chars), `EXPOSE_DOCS=false`, `COOKIE_SECURE=true`, explicit HTTPS `CORS_ORIGINS`, explicit `ALLOWED_HOSTS`, and HTTPS proxy configuration (`TRUST_PROXY_HEADERS` / `TRUSTED_PROXY_IPS`).
- [ ] Enforce controlled demo signup / quota protection around `POST /api/auth/register` and configure Google AI Studio quota/spend alerts.
- [ ] Apply database migrations `001`–`006` cleanly (`python -m app.db.migrate`) against production Neon PostgreSQL (`sslmode=require`) and assign any legacy unowned rows (`python -m app.db.assign_legacy_owner`).
- [ ] Set `REGISTRATION_MODE=closed` or `REGISTRATION_MODE=invite_only` with strong `REGISTRATION_INVITE_CODE` (>= 16 chars).
- [ ] Confirm single-process deployment limits (`workers=1` Uvicorn process unless upgrading `SlidingWindowRateLimiter`, `AIConcurrencyLimiter`, and `WorkflowRunManager` to Redis/external queue) and set `CONCURRENCY_LIMIT_ENABLED=true`, `MAX_CONCURRENT_AI_PER_USER`, `MAX_CONCURRENT_AI_GLOBAL` appropriately.
- [ ] Verify automated backups, log redaction, and monitoring across PostgreSQL (`users`, `refresh_sessions`, `knowledge_bases`, `documents`, `document_chunks`, `workflow_runs`, `execution_records`).

---

## 5. Optional Future Enhancements (Post-Module 14)

- **Distributed Coordination (Redis)**: Cross-worker rate limiting, concurrency slots, and multi-worker background job queue.
- **Account Management UI, Email Verification & Password Reset**
- **Persistent Server-Side Workflow & Agent Team CRUD**
- **Readiness Probe (`GET /api/health/ready`), Vector Index Scaling (`halfvec`/HNSW), KB Chunk Browser, SSE Streaming, KB Rename (`PATCH`) & Prompt Template CRUD**
