import { ArrowLeft, GitCommitHorizontal } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { PlaceholderModuleNotice } from '../components/shared/PlaceholderModuleNotice';
import { buttonStyles, Card, CardContent, CopyButton, PageHeader } from '../components/ui';

export function WorkflowRunDetailPage() {
  const { runId = '' } = useParams<{ runId: string }>();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workflow Run Monitor"
        description="Persistent workflow run progress, cooperative cancellation, and step-level execution trace."
        actions={
          <Link
            to="/workflows"
            className={buttonStyles({ variant: 'secondary', size: 'sm' })}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Workflow Studio
          </Link>
        }
      />

      <Card>
        <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs text-[#94a3b8]">Target Run ID Parameter</div>
            <code className="block font-mono text-sm text-[#f8fafc] break-all">
              {runId || '—'}
            </code>
          </div>
          {runId ? <CopyButton value={runId} label="Copy Run ID" /> : null}
        </CardContent>
      </Card>

      <PlaceholderModuleNotice
        icon={GitCommitHorizontal}
        moduleTitle="Persistent Run Monitor & Step Trace"
        plannedPhase="Phase 13E"
        summary="Live polling monitor with queue wait telemetry, cooperative cancellation, cited sources, and nested agent traces."
        capabilities={[
          'Poll GET /api/workflows/runs/{runId} and /steps automatically while queued or running.',
          'Cancel queued or running persistent executions cleanly with terminal state preservation.',
          'Inspect per-node attempt counts, condition branch decisions, durationMs, and agentMetadata.',
        ]}
        endpoints={[
          { method: 'GET', path: `/api/workflows/runs/${runId || '{runId}'}`, purpose: 'Fetch run status, timestamps, finalOutput, and sources.' },
          { method: 'GET', path: `/api/workflows/runs/${runId || '{runId}'}/steps`, purpose: 'Fetch ordered persisted step execution traces.' },
          { method: 'POST', path: `/api/workflows/runs/${runId || '{runId}'}/cancel`, purpose: 'Request cooperative cancellation.' },
        ]}
      />
    </div>
  );
}
