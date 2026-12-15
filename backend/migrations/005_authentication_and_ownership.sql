CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(120) NOT NULL,
    email VARCHAR(254) NOT NULL,
    password_hash TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (
        status IN ('active', 'disabled')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (email = LOWER(email))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower
    ON users (LOWER(email));

CREATE TABLE IF NOT EXISTS refresh_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    family_id UUID NOT NULL,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    replaced_by_session_id UUID NULL REFERENCES refresh_sessions(id) ON DELETE SET NULL,
    user_agent VARCHAR(255) NULL,
    ip_address VARCHAR(64) NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_sessions_user_id
    ON refresh_sessions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_refresh_sessions_family_id
    ON refresh_sessions (family_id);

CREATE INDEX IF NOT EXISTS idx_refresh_sessions_expires_at
    ON refresh_sessions (expires_at);

ALTER TABLE knowledge_bases
    ADD COLUMN IF NOT EXISTS user_id UUID NULL REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_knowledge_bases_user_created
    ON knowledge_bases (user_id, created_at DESC)
    WHERE user_id IS NOT NULL;

ALTER TABLE workflow_runs
    ADD COLUMN IF NOT EXISTS user_id UUID NULL REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_workflow_runs_user_created_id
    ON workflow_runs (user_id, created_at DESC, id DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_workflow_runs_user_status_created_id
    ON workflow_runs (user_id, status, created_at DESC, id DESC)
    WHERE user_id IS NOT NULL;

ALTER TABLE execution_records
    ADD COLUMN IF NOT EXISTS user_id UUID NULL REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_execution_records_user_created_id
    ON execution_records (user_id, created_at DESC, id DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_execution_records_user_type_created_id
    ON execution_records (user_id, execution_type, created_at DESC, id DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_execution_records_user_status_created_id
    ON execution_records (user_id, status, created_at DESC, id DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_execution_records_user_kb_created_id
    ON execution_records (user_id, knowledge_base_id, created_at DESC, id DESC)
    WHERE user_id IS NOT NULL AND knowledge_base_id IS NOT NULL;
