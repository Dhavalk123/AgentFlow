import { Activity } from 'lucide-react';
import { PlaceholderModuleNotice } from '../components/shared/PlaceholderModuleNotice';
import { PageHeader } from '../components/ui';

export function ExecutionsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Executions"
        description="Unified execution history, type/status filtering, aggregate statistics, and trace inspection."
      />

      <PlaceholderModuleNotice
        icon={Activity}
        moduleTitle="Unified Execution History & Telemetry"
        plannedPhase="Phase 13B"
        summary="Inspect persisted records across LLM generation, summarization, extraction, RAG, agents, agent teams, and workflows."
        capabilities={[
          'Filter execution records by executionType, status, knowledgeBaseId, and ISO-8601 date range.',
          'Inspect safe input metadata, output previews, metrics, sanitized error details, and durations.',
          'View aggregate totals and breakdown counts via GET /api/executions/stats.',
          'Jump directly from workflow execution records to persistent workflow run steps via workflowRunId.',
        ]}
        endpoints={[
          { method: 'GET', path: '/api/executions', purpose: 'Paginated execution history sorted newest first.' },
          { method: 'GET', path: '/api/executions/stats', purpose: 'Aggregate counts, average duration, and status breakdown.' },
          { method: 'GET', path: '/api/executions/{executionId}', purpose: 'Fetch full sanitized execution metadata and preview.' },
        ]}
      />
    </div>
  );
}
