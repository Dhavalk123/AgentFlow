# AgentFlow Security Architecture & Operations Guide

Last updated: **Module 14C (Production Deployment Hardening)**

---

## 1. First-Party Authentication Architecture

AgentFlow uses a first-party, single-tenant-user authentication architecture backed by PostgreSQL (`users` and `refresh_sessions` tables from [005_authentication_and_ownership.sql](file:///c:/Users/dhaval%20koriya/AgentFlow/backend/migrations/005_authentication_and_ownership.sql)):

- **Password Hashing (`Argon2id`)**:
  - Handled in `backend/app/auth/security.py` using `argon2-cffi` (`PasswordHasher(time_cost=3, memory_cost=65536, parallelism=4, hash_len=32, salt_len=16)`).
  - Plaintext passwords are never logged, stored, or returned in API payloads.
  - Missing-user login checks execute a dummy Argon2id verification (`verify_dummy_password()`) to equalize response timing and prevent account enumeration. Invalid password and unknown email always return identical `401 INVALID_CREDENTIALS`.
  - Passwords are validated for minimum length (`>= 8`), maximum length (`<= 128` to prevent Argon2 CPU DoS), non-whitespace content, and control character exclusion.
  - Transparent rehash (`password_needs_rehash`) runs on login if Argon2 parameters advance.
- **Short-Lived JWT Access Tokens (`HS256`)**:
  - Issued on `POST /api/auth/register`, `POST /api/auth/login`, and `POST /api/auth/refresh` via `PyJWT`.
  - Required verified claims: `sub` (user UUID), `iat`, `exp`, `iss` (`JWT_ISSUER`), `aud` (`JWT_AUDIENCE`), `type: "access"`, and `jti`.
  - Default lifetime: `ACCESS_TOKEN_EXPIRE_MINUTES=15` (`900` seconds).
  - Delivered in JSON responses and stored strictly in **frontend React/module memory** (`inMemoryAccessToken` in `frontend/src/api/client.ts`), never in `localStorage` or `sessionStorage`.
- **Active Account Enforcement (`get_current_user`)**:
  - Protected routes depend on `CurrentUser` or `AIRateLimitedUser` (`backend/app/auth/dependencies.py`), which verifies the Bearer JWT AND queries PostgreSQL `users` to confirm `status == 'active'`. Disabled accounts receive `403 ACCOUNT_DISABLED` across `/api/auth/me`, `/api/auth/refresh`, `/api/auth/login`, and protected APIs.

---

## 2. Refresh Session Rotation, Replay Detection & CSRF

- **Opaque Refresh Sessions**:
  - Generated via `secrets.token_urlsafe(48)` and persisted in PostgreSQL `refresh_sessions` as a SHA-256 hex digest (`hash_refresh_token`), never in plaintext.
  - Default lifetime: `REFRESH_TOKEN_EXPIRE_DAYS=7`.
  - Sent exclusively via `HttpOnly` cookie (`agentflow_refresh`, `Path=/api/auth`, `SameSite=lax`, `Secure=true` in production).
- **Access-Token Validity After Logout**:
  - `POST /api/auth/logout` clears browser cookies (`agentflow_refresh`, `agentflow_csrf`), drops the in-memory frontend access token, and revokes the PostgreSQL `refresh_sessions` row so no new tokens can be minted from that session.
  - Because Bearer JWT access tokens are stateless, an already-minted access token remains cryptographically valid until its short `exp` timestamp (`ACCESS_TOKEN_EXPIRE_MINUTES=15`, configurable down to `1` minute) unless the account itself is disabled (`get_current_user` checks `users.status == 'active'` in PostgreSQL on every request). Immediate pre-expiry access-token revocation after voluntary logout would require a per-`jti` revocation store.
- **Atomic Rotation & Replay Family Revocation**:
  - `POST /api/auth/refresh` locks the session row (`FOR UPDATE OF rs`), revokes the presented session (`replaced_by_session_id`), and issues a rotated refresh session inside the same `family_id`.
  - If a previously revoked refresh token is presented again, `refresh_user_session` revokes **all active sessions in that `family_id`**, commits the revocation to PostgreSQL outside the error-raising path (preventing transaction rollback), clears cookies, and returns `401 REFRESH_TOKEN_REUSE_DETECTED`.
- **CSRF Defense on Cookie Routes**:
  - `POST /api/auth/refresh` and `POST /api/auth/logout` enforce both:
    1. `Origin` header verification against configured `CORS_ORIGINS` (when `Origin` is present).
    2. Double-submit token validation matching the JS-readable `agentflow_csrf` cookie (`Path=/`) against the `X-CSRF-Token` request header using constant-time `hmac.compare_digest` (`403 CSRF_VALIDATION_FAILED` on mismatch).
- **Single-Flight Frontend Refresh & Session Epoch Isolation**:
  - Concurrent browser `401` responses share one in-flight `/api/auth/refresh` promise (`authApi.refreshSingleFlight`).
  - `AuthContext` tracks a monotonic `authEpoch` and clears non-health TanStack Query cache entries, `workflowSessionStore` snapshots, and active storage user IDs on logout, expired refresh failure, or account switch so late in-flight responses never hydrate into another account's UI.
  - Open-redirect protection (`sanitizeRedirectTarget`) permits only relative same-origin workspace paths.

---

## 3. Server-Side Ownership & Authorization Model

Every domain table and AI service isolates access strictly by `user_id` on the server:

| Resource / Operation | Ownership Enforcement |
|---|---|
| `knowledge_bases` | `user_id UUID REFERENCES users(id)` enforced on create, list, detail, and delete (`WHERE id = %s AND user_id = %s` returning `404` for unauthorized IDs). |
| `documents` & `document_chunks` | Inherits ownership via `JOIN knowledge_bases kb ON kb.id = ... AND kb.user_id = %s` on upload, listing, deletion, model check, and pgvector `<=>` cosine similarity queries. |
| Single Agent (`run_agent`) | `ToolExecutionContext.user_id` propagated from authenticated user; preflight KB verification and KB tools validate `kb.user_id == context.user_id` with `404` before model calls. |
| Multi-Agent Team (`run_agent_team`) | Propagates owner `user_id` into KB preflight and every nested agent iteration. |
| Workflow Engine (`run_workflow`) | Enforces owner `user_id` on KB preflight, tool nodes, nested agents, and nested teams. Dynamic argument injection of `knowledgeBaseId`, `knowledge_base_id`, `userId`, or `user_id` is blocked with `400 AUTHORIZATION_SCOPE_OVERRIDE_FORBIDDEN` or validator rejection. |
| Persistent Background Runs | `workflow_runs.user_id` persisted on `POST /api/workflows/runs`; background `WorkflowRunManager` jobs store `job.user_id` and pass it into `run_workflow`; list/detail/steps/cancel queries strictly filter `AND user_id = %s`. |
| Saved Workflows & Teams | `saved_workflows` and `saved_agent_teams` (`006_saved_definitions.sql`) enforce `user_id` ownership (`ON DELETE CASCADE`), `knowledge_base_id` `ON DELETE SET NULL`, `50` items/user cap, and `128 KB` definition payload cap; edits/deletes never mutate immutable `workflow_runs` snapshots. |
| Unified Execution History & Stats | `execution_records.user_id` and `_UNIFIED_EXECUTIONS_CTE` isolate `/api/executions`, `/api/executions/stats`, and `/api/executions/{id}` to `WHERE user_id = %s`. |
| Device-Local UI Presets | Saved workflow and agent team `localStorage` keys are namespaced by `user.id` (`agentflow.savedAgentTeams.v1:<userId>`, `agentflow.savedWorkflows.v1:<userId>`). Browser storage is convenience-only and not used for authorization. |

---

## 4. Legacy Unowned Data Handling

- Pre-Module-14A rows retain `user_id IS NULL`.
- All API list, detail, search, agent, workflow, and delete queries reject `user_id IS NULL` rows for ordinary authenticated users (`404` or excluded from lists), preventing cross-tenant exposure of historical data.
- Administrative reassignment is available strictly via CLI:
  ```bash
  python -m app.db.assign_legacy_owner --email owner@example.com --dry-run
  python -m app.db.assign_legacy_owner --email owner@example.com --apply
  ```
- This administrative assignment capability is never exposed as an HTTP route.

---

## 5. Rate Limiting, Middleware & Hardening

- **Sliding-Window Rate Limiter (`backend/app/auth/rate_limit.py`)**:
  - Enforced on `/api/auth/{register,login,refresh}` per client IP (`AUTH_RATE_LIMIT_PER_MINUTE=15`) and on AI/embedding/KB-AI/agent/workflow-execution routes per authenticated `user_id` (`AI_RATE_LIMIT_PER_MINUTE=30`).
  - Returns `429 RATE_LIMITED` with `Retry-After` header.
  - **Architectural Trade-Off**: `SlidingWindowRateLimiter` stores bounded timestamps in process memory. In multi-worker or multi-replica deployments, limits are enforced per worker process rather than globally; deploy Redis-backed rate limiting if strict cross-worker quotas are required later.
- **IP & Host Validation**:
  - `extract_client_ip` uses the direct peer socket address by default and honors `X-Forwarded-For` only when `TRUST_PROXY_HEADERS=true` AND the peer IP is in `TRUSTED_PROXY_IPS`.
  - `TrustedHostMiddleware` validates `Host` headers against `ALLOWED_HOSTS`.
- **Payload, Streaming & Concurrency Controls (`backend/app/main.py`, `backend/app/auth/concurrency.py`, `workflow_run_manager.py`)**:
  - Non-multipart API bodies exceeding `2 MB` (`2 * 1024 * 1024` bytes) are rejected with `413 PAYLOAD_TOO_LARGE` via both `Content-Length` pre-checks and streaming ASGI `receive` byte counting (blocking chunked requests that omit `Content-Length`).
  - Multipart upload routes enforce `<= 5 MB` streaming file limits (`MAX_MULTIPART_BODY_BYTES = 5 MB + 256 KB` ASGI receive stream guard catching chunked uploads without `Content-Length` using `413 FILE_TOO_LARGE`), `max_part_size = 64 KB` per non-file form field, and bounded part/field counts (`max_files=2`, `max_fields=20`).
  - Synchronous AI and document ingestion endpoints share an in-process `AIConcurrencyLimiter` enforced at the FastAPI dependency boundary (`require_ai_rate_limited_user`), failing fast with `429 AI_CONCURRENCY_LIMIT` or `429 SYSTEM_CONCURRENCY_LIMIT` + `Retry-After` headers. Default caps: `MAX_CONCURRENT_AI_PER_USER=3`, `MAX_CONCURRENT_AI_GLOBAL=8` (configurable via `CONCURRENCY_LIMIT_ENABLED`, `MAX_CONCURRENT_AI_PER_USER`, `MAX_CONCURRENT_AI_GLOBAL`). Keys are removed cleanly in `finally:` upon success, failure, timeout, or client disconnect (`asyncio.CancelledError`) so internal tracking cannot grow unboundedly and nested tool/agent calls inside a single top-level execution never re-acquire slots or self-deadlock.
  - Background workflow submission (`POST /api/workflows/runs`) acquires an HTTP concurrency slot only while validating and enqueuing the job, and releases that slot immediately upon returning HTTP `202`. Actual background workflow execution runs inside `WorkflowRunManager`'s dedicated bounded worker pool (`max_concurrent=2` active workers, `max_pending=20` queued runs per process), and internal tool/agent/team calls inside a workflow never re-acquire HTTP concurrency slots (preventing nested acquisition deadlocks). Peak concurrent AI load per process is therefore `MAX_CONCURRENT_AI_GLOBAL (8 sync) + WorkflowRunManager.max_concurrent (2 background) = 10` globally and up to `MAX_CONCURRENT_AI_PER_USER (3 sync) + 2 background = 5` for one account.
  - Responses include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cache-Control: no-store` on `/api/auth/*`, and `Strict-Transport-Security` when `APP_ENV=production`.
  - CORS allows explicit origins from `CORS_ORIGINS` (wildcard `*` rejected when credentials are enabled).
  - `/docs`, `/redoc`, and `/openapi.json` are disabled when `EXPOSE_DOCS=false` (default when `APP_ENV=production`).

---

## 6. Production Deployment Checklist

Set the following before setting `APP_ENV=production` (startup calls `validate_security_settings` and **fails closed** if any check fails):

1. `APP_ENV=production`
2. `JWT_SECRET`: cryptographically random secret `>= 32` characters (never placeholder values).
3. `COOKIE_SECURE=true` (HTTPS required for refresh & CSRF cookies).
4. `COOKIE_SAMESITE=lax` (recommended with same-origin Vercel `/api` proxy) or `none` (requires HTTPS cross-origin frontend + `COOKIE_SECURE=true`).
5. `CORS_ORIGINS`: explicit `https://` origin(s) (e.g. `https://YOUR_VERCEL_APP.vercel.app`), no `*` wildcard.
6. `ALLOWED_HOSTS`: explicit production backend hostname(s) (e.g. `YOUR_RENDER_SERVICE.onrender.com`), no `*` wildcard and no `testserver`.
7. `EXPOSE_DOCS=false` unless Swagger is explicitly required in production.
8. `DATABASE_URL`: valid `postgresql://` URI enforcing TLS (`?sslmode=require`, `verify-ca`, or `verify-full`) with non-placeholder host/credentials.
9. `REGISTRATION_MODE=closed` (production default) or `REGISTRATION_MODE=invite_only` with `REGISTRATION_INVITE_CODE` (`>= 16` chars); keep `ALLOW_UNRESTRICTED_PRODUCTION_SIGNUP=false`.
10. Apply all migrations `001`–`006` (`python -m app.db.migrate`) and verify legacy record ownership (`python -m app.db.assign_legacy_owner`) when applicable.

See root [DEPLOYMENT.md](file:///c:/Users/dhaval%20koriya/AgentFlow/DEPLOYMENT.md) for Render Free, Vercel Hobby, and Neon Free step-by-step configuration.

---

## 7. Current Scope Boundaries / Known Limitations

- Single-process in-memory sliding-window rate limiter and in-memory `AIConcurrencyLimiter` (`per_user=3, global=8`, plus background `WorkflowRunManager` `max_concurrent=2, max_pending=20`) are not synchronized across multiple Uvicorn worker processes or distributed instances; deploy with `--workers 1` until Redis-backed coordination is introduced.
- **Registration Policy & Gemini Quota Protection**:
  - Account registration is controlled via `REGISTRATION_MODE` (`open`, `invite_only`, `closed`), defaulting safely to `closed` in `APP_ENV=production` and validated via constant-time `hmac.compare_digest` in `invite_only` mode (`REGISTRATION_INVITE_CODE >= 16` chars in production). `validate_security_settings` blocks `REGISTRATION_MODE=open` in production unless `ALLOW_UNRESTRICTED_PRODUCTION_SIGNUP=true`.
  - All authenticated accounts share one backend `GOOGLE_GENERATIVE_AI_API_KEY`. Use `invite_only` or `closed` registration in production and configure Google AI Studio quota/rate-limit monitoring before sharing access.
- Stateless JWT access tokens remain valid until expiry (`<= 15` minutes default) after voluntary logout (unlike disabled accounts, which are blocked immediately on every request via PostgreSQL `users.status`).
- No email verification, password reset via email, or user account management UI is included yet (documented in `frontend/MODULE14_CHECKLIST.md`).
- Local browser presets (`localStorage`) stay on the client machine only unless explicitly imported to account storage (`saved_workflows` / `saved_agent_teams`).
