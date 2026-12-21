CREATE TABLE IF NOT EXISTS saved_workflows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    knowledge_base_id UUID NULL REFERENCES knowledge_bases(id) ON DELETE SET NULL,
    definition JSONB NOT NULL,
    presentation JSONB NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_saved_workflows_user_updated_id
    ON saved_workflows (user_id, updated_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS saved_agent_teams (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    knowledge_base_id UUID NULL REFERENCES knowledge_bases(id) ON DELETE SET NULL,
    definition JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_saved_agent_teams_user_updated_id
    ON saved_agent_teams (user_id, updated_at DESC, id DESC);
