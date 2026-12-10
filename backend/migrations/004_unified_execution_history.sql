CREATE TABLE IF NOT EXISTS execution_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    execution_type VARCHAR(32) NOT NULL CHECK (
        execution_type IN (
            'llm_generation',
            'summarization',
            'extraction',
            'rag',
            'agent',
            'agent_team',
            'workflow'
        )
    ),
    operation_name VARCHAR(160) NOT NULL,
    status VARCHAR(24) NOT NULL CHECK (
        status IN (
            'queued',
            'running',
            'completed',
            'failed',
            'timed_out',
            'cancelled',
            'budget_exhausted'
        )
    ),
    model VARCHAR(120) NULL,
    knowledge_base_id UUID NULL REFERENCES knowledge_bases(id) ON DELETE SET NULL,
    workflow_run_id UUID NULL REFERENCES workflow_runs(id) ON DELETE SET NULL,
    input_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    output_preview TEXT NULL,
    metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
    error JSONB NULL,
    duration_ms INTEGER NULL CHECK (duration_ms IS NULL OR duration_ms >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ NULL,
    completed_at TIMESTAMPTZ NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_execution_records_created_id
    ON execution_records(created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_execution_records_type_created_id
    ON execution_records(execution_type, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_execution_records_status_created_id
    ON execution_records(status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_execution_records_kb_created_id
    ON execution_records(knowledge_base_id, created_at DESC, id DESC)
    WHERE knowledge_base_id IS NOT NULL;
