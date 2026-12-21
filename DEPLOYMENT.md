# AgentFlow — Free Cloud Deployment Guide (Module 14C)

This guide covers deploying **AgentFlow** on completely free cloud tiers using **GitHub Free**, **Neon Free**, **Render Free**, **Vercel Hobby**, and **Google AI Studio** without paid add-ons, background worker services, or persistent disks.

---

## 1. Architecture Overview

```text
Browser (HTTPS)
  │
  ▼
Vercel Hobby (frontend/, Vite -> dist/)
  ├── Static & React Router routes (/((?!api/).*)) ──► /index.html
  └── Same-origin API proxy (/api/:path*) ───────────► Render Free (backend/, FastAPI, workers=1)
                                                         ├── Neon Free PostgreSQL + pgvector (?sslmode=require)
                                                         └── Google AI Studio (Gemini generation + embeddings)
```

Why same-origin `/api/*` proxying via [vercel.json](file:///c:/Users/dhaval%20koriya/AgentFlow/frontend/vercel.json) is used:
- Frontend requests stay relative (`/api/...` with `VITE_API_BASE_URL` empty), matching local Vite development.
- Refresh (`agentflow_refresh`, `HttpOnly`, `Path=/api/auth`) and CSRF (`agentflow_csrf`, `Path=/`) cookies become **first-party same-origin cookies** (`COOKIE_SECURE=true`, `COOKIE_SAMESITE=lax`), avoiding third-party cookie blocking.

---

## 2. Deployment Sequence

### Step 1 — Push Repository to GitHub Free
1. Confirm `.env`, `backend/.env`, `frontend/.env`, `.venv/`, `node_modules/`, and `frontend/test-results.txt` are untracked/ignored by [`.gitignore`](file:///c:/Users/dhaval%20koriya/AgentFlow/.gitignore).
2. Never commit API keys, `DATABASE_URL` credentials, `JWT_SECRET`, or `REGISTRATION_INVITE_CODE`.
3. Push the branch (`master` or your release branch) to GitHub.

### Step 2 — Create Production Database on Neon Free
1. Create a **separate production project/database** on Neon Free (do not reuse your development database or run destructive resets).
2. Copy the PostgreSQL connection string (`postgresql://USER:PASSWORD@ENDPOINT.neon.tech/DBNAME?sslmode=require`).
3. Verify TLS is enforced (`?sslmode=require`). AgentFlow's production startup validator rejects missing, placeholder, or non-TLS `DATABASE_URL` strings.
4. Migrations `001`–`006` enable `CREATE EXTENSION IF NOT EXISTS vector` (`pgvector`) in [001_initial_knowledge_base.sql](file:///c:/Users/dhaval%20koriya/AgentFlow/backend/migrations/001_initial_knowledge_base.sql) and create `vector(3072)` storage, persistent runs, execution history, auth/ownership tables, and saved workflow/team definitions.

### Step 3 — Run Production Database Migrations Explicitly
Render Free does not include paid `preDeployCommand` hooks. Run migrations explicitly from your local terminal against the **production** Neon `DATABASE_URL` before deploying backend updates (idempotent via `schema_migrations`):

**PowerShell (Windows):**
```powershell
cd backend
.\.venv\Scripts\Activate.ps1
$env:DATABASE_URL="postgresql://USER:PASSWORD@ENDPOINT.neon.tech/DBNAME?sslmode=require"
python -m app.db.migrate
Remove-Item Env:DATABASE_URL
```

**macOS / Linux:**
```bash
cd backend
DATABASE_URL="postgresql://USER:PASSWORD@ENDPOINT.neon.tech/DBNAME?sslmode=require" python -m app.db.migrate
```

*(Only if migrating an existing database that contains pre-Module-14A `user_id IS NULL` rows: register the owner account first, then run `python -m app.db.assign_legacy_owner --email OWNER_EMAIL --dry-run` and `--apply`.)*

### Step 4 — Deploy Backend on Render Free
You can deploy via [render.yaml](file:///c:/Users/dhaval%20koriya/AgentFlow/render.yaml) (Render Blueprint) or manually create a **Web Service** on Render Free with:

- **Root Directory**: `backend`
- **Runtime**: `Python 3` (pinned to `3.13.1` via [`.python-version`](file:///c:/Users/dhaval%20koriya/AgentFlow/backend/.python-version) / `PYTHON_VERSION`)
- **Instance Type**: `Free`
- **Build Command**: `pip install -r requirements.txt`
- **Start Command**: `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`
- **Health Check Path**: `/api/health`

Note the assigned Render hostname: `YOUR_RENDER_SERVICE.onrender.com`.

### Step 5 — Point Vercel Proxy & Deploy Frontend on Vercel Hobby
1. Update the `/api/:path*` destination in [vercel.json](file:///c:/Users/dhaval%20koriya/AgentFlow/frontend/vercel.json) from `https://YOUR_RENDER_SERVICE.onrender.com/api/:path*` to your actual Render HTTPS URL and commit that change.
2. Import the GitHub repository in **Vercel Hobby** with:
   - **Root Directory**: `frontend`
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Leave `VITE_API_BASE_URL` unset/empty so requests use relative `/api/...`.
4. Note the assigned Vercel origin: `https://YOUR_VERCEL_APP.vercel.app`.

### Step 6 — Finalize Render Origin & Host Settings
Set `CORS_ORIGINS` (`https://YOUR_VERCEL_APP.vercel.app`) and `ALLOWED_HOSTS` (`YOUR_RENDER_SERVICE.onrender.com`) in Render, then trigger a redeploy if needed.

---

## 3. Environment Variables Reference

### Backend (Render Environment Variables)

Generate secrets locally with:
```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

| Variable | Required | Production Example / Safe Placeholder | Notes |
|---|---|---|---|
| `APP_ENV` | Yes | `production` | Activates fail-closed security validation (`validate_security_settings`) and HSTS headers. |
| `PYTHON_VERSION` | Recommended | `3.13.1` | Matches [`.python-version`](file:///c:/Users/dhaval%20koriya/AgentFlow/backend/.python-version) and tested runtime. |
| `DATABASE_URL` | Yes | `postgresql://USER:PASSWORD@EP_HOST.neon.tech/neondb?sslmode=require` | Must be valid PostgreSQL URI with `sslmode=require`, `verify-ca`, or `verify-full`. |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Yes | `your_google_ai_studio_api_key` | Required for all Gemini generation and embedding requests. |
| `JWT_SECRET` | Yes | `<random >=32 char urlsafe secret>` | Fail-closed if missing, `< 32` chars, or placeholder string. |
| `CORS_ORIGINS` | Yes | `https://YOUR_VERCEL_APP.vercel.app` | Exact `https://` origin(s); no `*`. Checked by CORS and `Origin` CSRF validation on `/api/auth/refresh` and `/logout`. |
| `ALLOWED_HOSTS` | Yes | `YOUR_RENDER_SERVICE.onrender.com` | **Must include your Render backend hostname** (`Host` sent by Vercel proxy to Render). Exclude `testserver` and `*`. |
| `COOKIE_SECURE` | Yes | `true` | Required in production; enforces HTTPS-only cookies. |
| `COOKIE_SAMESITE` | Yes | `lax` | Use `lax` for Vercel same-origin `/api` proxy (`none` only if calling Render cross-origin directly over HTTPS). |
| `EXPOSE_DOCS` | Recommended | `false` | Disables `/docs`, `/redoc`, and `/openapi.json` in production. |
| `REGISTRATION_MODE` | Recommended | `invite_only` | Production defaults to `closed`. Use `invite_only` for controlled multi-user pilot access on a shared Gemini key. |
| `REGISTRATION_INVITE_CODE` | If `invite_only` | `<random >=16 char invite code>` | Enforced >= 16 chars in production; validated with constant-time `hmac.compare_digest`. |
| `ALLOW_UNRESTRICTED_PRODUCTION_SIGNUP` | No | `false` | Keep `false` when sharing one Gemini API key across users. |
| `GEMINI_MODEL` | Optional | `gemini-3.5-flash-lite` | **Verify availability and free-tier quotas in Google AI Studio before deploy.** |
| `GEMINI_EMBEDDING_MODEL` | Optional | `gemini-embedding-001` | **Verify in Google AI Studio before deploy; must produce 3072 dimensions for `001_initial_knowledge_base.sql`.** |
| `TRUST_PROXY_HEADERS` | Optional | `false` | Keep `false` behind Render/Vercel dynamic proxy IPs so spoofed `X-Forwarded-For` headers are ignored. |
| `TRUSTED_PROXY_IPS` | Optional | *(empty)* | Only set if direct proxy peer IPs are static and known. |
| `RATE_LIMIT_ENABLED` | Optional | `true` | Sliding-window limits (`AUTH_RATE_LIMIT_PER_MINUTE=15`, `AI_RATE_LIMIT_PER_MINUTE=30`). |
| `CONCURRENCY_LIMIT_ENABLED` | Optional | `true` | Active execution guards (`MAX_CONCURRENT_AI_PER_USER=3`, `MAX_CONCURRENT_AI_GLOBAL=8`). |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Optional | `15` | Bounded `1`–`60` min. |
| `REFRESH_TOKEN_EXPIRE_DAYS` | Optional | `7` | Bounded `1`–`90` days. |

### Frontend (Vercel Environment Variables)

- Leave `VITE_API_BASE_URL` **empty/unset** so the browser sends relative `/api/...` calls through Vercel's rewrite proxy.
- **Never** add secrets, API keys, invite codes, or database URLs to any `VITE_*` variable (Vite embeds `VITE_*` values directly into public client bundles).

---

## 4. Proxy, Cookies, Host Headers & Registration Notes

1. **Rewrite Precedence**: In [vercel.json](file:///c:/Users/dhaval%20koriya/AgentFlow/frontend/vercel.json), `/api/:path*` appears **before** `/((?!api/).*)` so API requests proxy to Render instead of serving `index.html`. React Router deep links (e.g., `/workflows`, `/workflows/runs/<id>`, `/knowledge-bases/<id>`, `/guide`) rewrite to `/index.html` and survive browser refresh.
2. **Host Header vs Origin Header**:
   - Vercel sets the outbound `Host` header to `YOUR_RENDER_SERVICE.onrender.com` -> `ALLOWED_HOSTS` on Render must include `YOUR_RENDER_SERVICE.onrender.com`.
   - The browser sends `Origin: https://YOUR_VERCEL_APP.vercel.app` on `POST` routes -> `CORS_ORIGINS` on Render must include `https://YOUR_VERCEL_APP.vercel.app` so `verify_cookie_csrf` passes on `/api/auth/refresh` and `/api/auth/logout`.
3. **Registration Policy**: With `REGISTRATION_MODE=invite_only`, `GET /api/auth/registration-policy` tells `RegisterPage` to require an invitation code without exposing the secret. Set `REGISTRATION_MODE=closed` once required accounts are created if no further signups are needed.

---

## 5. Free-Tier Limitations & Operational Realities

- **Render Free Spin-Down & Cold Starts**: Render Free web services sleep after ~15 minutes of inactivity and take ~30–60 seconds to cold-start. Because [config.ts](file:///c:/Users/dhaval%20koriya/AgentFlow/frontend/src/api/config.ts) uses a `5_000 ms` health check timeout (`healthCheckMs`), the UI status indicator may briefly show disconnected while waking Render, then recover on the next poll. Logins/first requests during cold start may also need one retry.
- **Single Worker Requirement (`--workers 1`)**: `SlidingWindowRateLimiter`, `AIConcurrencyLimiter`, and `WorkflowRunManager` run in local process memory. Keep `--workers 1` on Render Free (`512 MB` RAM limit); multi-worker scaling requires Redis coordination first.
- **Process Restarts & Background Workflows**: Render restarts and redeploys terminate in-memory background worker tasks. On next boot, `WorkflowRunManager.startup()` marks leftover `queued`/`running` runs and executions as `SERVER_RESTARTED` while preserving user ownership.
- **Vercel Proxy Timeouts on Long Synchronous AI Calls**: Vercel enforces platform proxy/serverless execution timeouts on HTTP requests. Synchronous runs (`/api/workflows/run`, `/api/agents/run`, `/api/agent-teams/run`) can run up to `60s`–`180s` and may hit proxy gateway timeouts (`504`) before completion. **Always prefer background workflow execution (`POST /api/workflows/runs`)** for multi-step or agent-heavy workflows, which returns `202 Accepted` immediately and polls `GET /api/workflows/runs/{runId}` safely.
- **Neon Free Auto-Suspend & Pool Sizing**: Neon Free suspends compute after ~5 minutes of inactivity (0.5–3s cold wakeup). AgentFlow's pool ([pool.py](file:///c:/Users/dhaval%20koriya/AgentFlow/backend/app/db/pool.py)) is sized conservatively (`min_size=1`, `max_size=5`, `max_idle=300s`, `timeout=10s`, `check_connection`) for single-worker free-tier use.
- **Health Endpoint Limitation**: `GET /api/health` checks FastAPI HTTP process liveness only. It does **not** probe Neon PostgreSQL (`SELECT 1`) or Google Gemini availability.
- **Gemini Free-Tier Quotas**: All accounts share `GOOGLE_GENERATIVE_AI_API_KEY`. Free-tier RPM/TPM/RPD limits vary by model and Google AI Studio account status; verify `GEMINI_MODEL` and `GEMINI_EMBEDDING_MODEL` in Google AI Studio and set provider quota alerts before sharing access.

---

## 6. Troubleshooting

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Startup fails with `RuntimeError` | Missing/weak `JWT_SECRET`, `COOKIE_SECURE=false`, `http://` in `CORS_ORIGINS`, `REGISTRATION_MODE=open`, or missing/non-TLS `DATABASE_URL` | Fix Render env vars per Section 3 and redeploy. |
| `400 Invalid host header` on `/api/*` | Render hostname missing from `ALLOWED_HOSTS` | Set `ALLOWED_HOSTS=YOUR_RENDER_SERVICE.onrender.com`. |
| `403 CSRF_VALIDATION_FAILED` on refresh/logout | Vercel URL missing from `CORS_ORIGINS`, mixed HTTP/HTTPS, or stale cookies | Ensure `CORS_ORIGINS=https://YOUR_VERCEL_APP.vercel.app`, `VITE_API_BASE_URL` empty, `COOKIE_SECURE=true`, `COOKIE_SAMESITE=lax`. |
| `503 DATABASE_UNAVAILABLE` or `DATABASE_ERROR` | Neon cold wakeup timeout or unapplied migrations `001`–`006` | Retry once after Neon wakes; verify `python -m app.db.migrate` ran against production `DATABASE_URL`. |
| `504` / proxy timeout on sync workflow | Long 60–180s sync workflow exceeded Vercel/Render HTTP proxy timeout | Switch to **Run in Background** (`POST /api/workflows/runs`). |
| `429` / `503` AI provider error | Google AI Studio free-tier rate limit or invalid/deprecated model ID | Wait briefly (`Retry-After`), or verify `GEMINI_MODEL` / `GEMINI_EMBEDDING_MODEL` in Google AI Studio. |

---

## 7. Post-Deploy Smoke Test Checklist

1. `GET https://YOUR_VERCEL_APP.vercel.app/api/health` -> `200 OK` (`{"status": "ok", ...}`).
2. `GET https://YOUR_VERCEL_APP.vercel.app/docs` -> `404 Not Found` (when `EXPOSE_DOCS=false`).
3. `GET https://YOUR_VERCEL_APP.vercel.app/api/auth/registration-policy` -> `{"mode": "invite_only", "inviteCodeRequired": true}`.
4. Register test user via UI with invite code -> lands on Overview; reload browser directly on `/workflows` and `/knowledge-bases` -> SPA loads and refresh token restores session (`POST /api/auth/refresh` returns `200`).
5. Create a Knowledge Base, upload a small `.txt`/`.pdf` document, run `Ask Documents`, and verify grounded citations.
6. Run a workflow via **Run in Background** (`POST /api/workflows/runs`), open `/workflows/runs/<runId>`, refresh the page mid/post-run, and confirm historical graph reconstruction + Execution History isolation.
7. Sign out (`POST /api/auth/logout`) and confirm protected endpoints return `401`.

---

## 8. Rollback Procedure

- **Frontend (Vercel)**: In Vercel Dashboard -> **Deployments**, promote the previous working deployment (**Instant Rollback**).
- **Backend (Render)**: In Render Dashboard -> **Events / Deploys**, redeploy the previous known-good commit (`Manual Deploy` -> previous commit).
- **Database (Neon)**: Migrations `001`–`006` are additive and forward-only. Do not run destructive `DROP` statements against production data; use Neon point-in-time/branch restore only if schema recovery is genuinely required.
