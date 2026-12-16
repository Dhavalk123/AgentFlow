import { useState } from 'react';
import { CheckCircle2, RefreshCw, Server } from 'lucide-react';
import { ActiveWorkflowRunsCard } from '../components/dashboard/ActiveWorkflowRunsCard';
import { DashboardKpis } from '../components/dashboard/DashboardKpis';
import { ExecutionAnalyticsCharts } from '../components/dashboard/ExecutionAnalyticsCharts';
import { KnowledgeBaseOverviewCard } from '../components/dashboard/KnowledgeBaseOverviewCard';
import { QuickStartActions } from '../components/dashboard/QuickStartActions';
import { RecentActivityCard } from '../components/dashboard/RecentActivityCard';
import { ExecutionDetailDrawer } from '../components/executions/ExecutionDetailDrawer';
import { FriendlyErrorCard } from '../components/shared/FriendlyErrorCard';
import {
  Button,
  Card,
  CardContent,
  InfoHelp,
  LoadingSpinner,
  PageHeader,
  StatusIndicator,
} from '../components/ui';
import { useBackendHealth } from '../hooks/useBackendHealth';
import { useExecutionsList, useExecutionStats } from '../hooks/useExecutions';
import { useKnowledgeBases } from '../hooks/useKnowledgeBases';
import { formatTimestamp } from '../lib/executionUtils';

export function OverviewPage() {
  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null);

  const health = useBackendHealth();
  const statsQuery = useExecutionStats();
  const recentQuery = useExecutionsList({ limit: 10, offset: 0 });
  const kbQuery = useKnowledgeBases();

  const isRefreshing =
    statsQuery.isFetching || recentQuery.isFetching || kbQuery.isFetching || health.isFetching;

  const latestSyncAt = Math.max(
    statsQuery.dataUpdatedAt || 0,
    recentQuery.dataUpdatedAt || 0,
    kbQuery.dataUpdatedAt || 0,
  );

  const handleRefreshAll = () => {
    health.refetch();
    void statsQuery.refetch();
    void recentQuery.refetch();
    void kbQuery.refetch();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workspace Overview"
        description="Monitor AI activity, active workflows, and document knowledge bases across AgentFlow."
        badge={
          isRefreshing ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#94a3b8]">
              <LoadingSpinner size="sm" label="Refreshing dashboard" />
              <span>Updating…</span>
            </span>
          ) : latestSyncAt > 0 ? (
            <span className="text-xs text-[#64748b]">
              Updated {formatTimestamp(new Date(latestSyncAt).toISOString())}
            </span>
          ) : null
        }
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={isRefreshing}
            onClick={handleRefreshAll}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh All
          </Button>
        }
      />

      {/* Quick Start Actions */}
      <QuickStartActions />

      {/* Backend Connectivity Summary */}
      <Card>
        <CardContent className="px-4 py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[rgba(148,163,184,0.18)] bg-[#131c31] text-[#818cf8]">
              <Server className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#f1f5f9]">
                  <span>API Server Status</span>
                  <InfoHelp topicId="backendHealth" />
                </span>
                <StatusIndicator
                  status={health.connectionState}
                  label={
                    health.connectionState === 'connected'
                      ? 'Connected'
                      : health.connectionState === 'checking'
                        ? 'Checking'
                        : health.connectionState === 'disconnected'
                          ? 'Disconnected'
                          : 'Error'
                  }
                />
                {health.connectionState === 'connected' && health.latencyMs !== null ? (
                  <span className="font-mono text-[11px] text-[#94a3b8]">
                    {health.latencyMs} ms
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-[#94a3b8] mt-0.5">
                {health.connectionState === 'connected' && health.data ? (
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3 text-[#10b981]" aria-hidden="true" />
                    {health.data.message}. Database and AI availability are checked per section below.
                  </span>
                ) : health.connectionState === 'checking' ? (
                  'Checking HTTP connection to FastAPI backend…'
                ) : (
                  'FastAPI backend could not be verified.'
                )}
              </p>
            </div>
          </div>

          {health.connectionState === 'disconnected' ||
          health.connectionState === 'unexpected_error' ? (
            <div className="w-full sm:w-auto">
              <FriendlyErrorCard
                error={new Error(health.errorMessage ?? 'Backend unavailable')}
                resourceLabel="API server"
                onRetry={health.refetch}
              />
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Performance Metrics */}
      <section aria-label="Workspace performance metrics" className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
          Performance Metrics
        </h2>
        <DashboardKpis
          stats={statsQuery.data}
          isLoading={statsQuery.isPending}
          isError={statsQuery.isError}
          error={statsQuery.error}
          onRetry={() => {
            void statsQuery.refetch();
          }}
        />
      </section>

      {/* Execution Analytics */}
      <section aria-label="Execution analytics" className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
          Execution Analytics
        </h2>
        <ExecutionAnalyticsCharts
          stats={statsQuery.data}
          isLoading={statsQuery.isPending}
          isError={statsQuery.isError}
          error={statsQuery.error}
          onRetry={() => {
            void statsQuery.refetch();
          }}
        />
      </section>

      {/* Active Workflows */}
      <ActiveWorkflowRunsCard />

      {/* Recent Activity */}
      <RecentActivityCard
        executions={recentQuery.data?.executions}
        isLoading={recentQuery.isPending}
        isError={recentQuery.isError}
        error={recentQuery.error}
        onRetry={() => {
          void recentQuery.refetch();
        }}
        onInspect={(id) => setSelectedExecutionId(id)}
      />

      {/* Knowledge Base Inventory */}
      <KnowledgeBaseOverviewCard />

      {/* Reusable Execution Detail Inspector */}
      <ExecutionDetailDrawer
        executionId={selectedExecutionId}
        onClose={() => setSelectedExecutionId(null)}
        knowledgeBaseMap={kbQuery.knowledgeBaseMap}
        isKbLoading={kbQuery.isPending}
      />
    </div>
  );
}
