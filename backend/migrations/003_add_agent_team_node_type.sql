DO $$
DECLARE
    constraint_name TEXT;
BEGIN
    SELECT conname INTO constraint_name
    FROM pg_constraint
    WHERE conrelid = 'workflow_run_steps'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%node_type%';

    IF constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE workflow_run_steps DROP CONSTRAINT %I', constraint_name);
    END IF;
END $$;

ALTER TABLE workflow_run_steps
    ADD CONSTRAINT workflow_run_steps_node_type_check
    CHECK (node_type IN ('input', 'tool', 'agent', 'agent_team', 'condition', 'output'));
