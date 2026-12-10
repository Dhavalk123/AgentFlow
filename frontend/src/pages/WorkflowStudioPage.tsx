import { Workflow } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PlaceholderModuleNotice } from '../components/shared/PlaceholderModuleNotice';
import { buttonStyles, PageHeader } from '../components/ui';

export function WorkflowStudioPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Workflow Studio"
        description="Design deterministic DAG workflows with input, tool, agent, agent_team, condition, and output nodes."
        actions={
          <Link
            to="/workflows/runs/example-run-id"
            className={buttonStyles({ variant: 'secondary', size: 'sm' })}
          >
            Inspect Run Route Shell
          </Link>
        }
      />

      <PlaceholderModuleNotice
        icon={Workflow}
        moduleTitle="Visual Workflow Builder & Runner"
        plannedPhase="Phase 13E"
        summary="Interactive DAG canvas, node inspector, pre-execution validation, and synchronous or persistent background execution."
        capabilities={[
          'Load built-in workflow templates (text summarization, candidate screening, KB research summary).',
          'Visual node graph supporting input, tool, agent, agent_team, true/false condition, and output nodes (max 20 nodes, 40 edges).',
          'Typed {{input.*}} and {{nodes.<id>.output.*}} reference helper plus strict DAG pre-validation.',
          'Run synchronously (180s max budget) or submit persistent background runs with polling.',
        ]}
        endpoints={[
          { method: 'GET', path: '/api/workflows/templates', purpose: 'List built-in starter workflow DAGs.' },
          { method: 'POST', path: '/api/workflows/validate', purpose: 'Validate structure, tools, cycles, and references.' },
          { method: 'POST', path: '/api/workflows/run', purpose: 'Execute a DAG synchronously and return node trace.' },
          { method: 'POST', path: '/api/workflows/runs', purpose: 'Submit persistent background workflow run (HTTP 202).' },
        ]}
      />
    </div>
  );
}
