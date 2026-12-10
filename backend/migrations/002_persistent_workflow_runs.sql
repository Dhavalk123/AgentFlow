CREATE TABLE IF NOT EXISTS workflow_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workflow_name VARCHAR(120) NOT NULL,
    workflow_definition JSONB NOT NULL,
    knowledge_base_id UUID NULL REFERENCES knowledge_bases(id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL CHECK (
        status IN ('queued', 'running', 'completed', 'failed', 'timed_out', 'cancelled')
    ),
    input_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    final_output JSONB NULL,
    sources JSONB NOT NULL DEFAULT '[]'::jsonb,
    source_references JSONB NOT NULL DEFAULT '[]'::jsonb,
    error JSONB NULL,
    executed_nodes INTEGER NOT NULL DEFAULT 0 CHECK (executed_nodes >= 0),
    current_node_id VARCHAR(120) NULL,
    duration_ms INTEGER NULL CHECK (duration_ms IS NULL OR duration_ms >= 0),
    queue_wait_ms INTEGER NULL CHECK (queue_wait_ms IS NULL OR queue_wait_ms >= 0),
    cancel_requested_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ NULL,
    completed_at TIMESTAMPTZ NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_created_id
    ON workflow_runs(created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_status_created_id
    ON workflow_runs(status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_kb_id
    ON workflow_runs(knowledge_base_id)
    WHERE knowledge_base_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS workflow_run_steps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
    node_id VARCHAR(120) NOT NULL,
    node_type VARCHAR(32) NOT NULL CHECK (
        node_type IN ('input', 'tool', 'agent', 'condition', 'output')
    ),
    execution_sequence INTEGER NOT NULL CHECK (execution_sequence >= 1),
    status VARCHAR(20) NOT NULL CHECK (
        status IN ('running', 'completed', 'failed', 'timed_out', 'cancelled')
    ),
    attempt_count INTEGER NOT NULL DEFAULT 1 CHECK (attempt_count >= 1),
    input_summary TEXT NULL,
    output_summary TEXT NULL,
    selected_branch VARCHAR(16) NULL CHECK (
        selected_branch IS NULL OR selected_branch IN ('true', 'false')
    ),
    agent_metadata JSONB NULL,
    error JSONB NULL,
    duration_ms INTEGER NULL CHECK (duration_ms IS NULL OR duration_ms >= 0),
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ NULL,
    UNIQUE (run_id, execution_sequence)
);

CREATE INDEX IF NOT EXISTS idx_workflow_run_steps_run_seq
    ON workflow_run_steps(run_id, execution_sequence ASC);
