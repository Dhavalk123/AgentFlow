import { Activity, CheckCircle2, Clock, HelpCircle, Layers, XCircle } from 'lucide-react';
import { computeExecutionKpis, formatDuration } from '../../lib/executionUtils';
import type { ExecutionStatsResponse } from '../../types/api';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import { Card, CardContent, Skeleton, StatusIndicator, Tooltip } from '../ui';

export interface DashboardKpisProps {
  stats: ExecutionStatsResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
}

export function DashboardKpis({
  stats,
  isLoading,
  isError,
  error,
  onRetry,
}: DashboardKpisProps) {
  if (isLoading && !stats) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-4 space-y-3">
                <Skeleton className="h-3.5 w-28" />
                <Skeleton className="h-7 w-20" />
                <Skeleton className="h-3 w-36" />
              </CardContent>
            </Card>
          ))}
        </div>
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }

  if (isError && !stats) {
    return (
      <FriendlyErrorCard
        error={error}
        resourceLabel="Performance metrics"
        onRetry={onRetry}
      />
    );
  }

  if (!stats) {
    return null;
  }

  const kpis = computeExecutionKpis(stats);

  return (
    <div className="space-y-3">
      {/* Primary Metric Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card variant="elevated">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#94a3b8]">
              <span>Total Activity</span>
              <Layers className="h-4 w-4 text-[#818cf8]" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-semibold text-[#f8fafc] tabular-nums">
              {kpis.totalExecutions.toLocaleString()}
            </div>
            <p className="text-xs text-[#94a3b8]">
              {kpis.terminalExecutions.toLocaleString()} finished ·{' '}
              {kpis.inProgressExecutions.toLocaleString()} active
            </p>
          </CardContent>
        </Card>

        <Card variant="elevated">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#94a3b8]">
              <span className="inline-flex items-center gap-1">
                <span>Success Rate</span>
                <Tooltip content="Successful runs divided by finished runs (excludes queued and running executions).">
                  <button
                    type="button"
                    aria-label="How success rate is calculated"
                    className="text-[#64748b] hover:text-[#cbd5e1] cursor-help"
                  >
                    <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </Tooltip>
              </span>
              <CheckCircle2 className="h-4 w-4 text-[#10b981]" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-semibold text-[#f8fafc] tabular-nums">
              {kpis.successRatePercent !== null ? `${kpis.successRatePercent}%` : '—'}
            </div>
            <p className="text-xs text-[#94a3b8]">
              {kpis.terminalExecutions > 0
                ? `${kpis.successfulExecutions.toLocaleString()} of ${kpis.terminalExecutions.toLocaleString()} finished succeeded`
                : 'No finished runs yet'}
            </p>
          </CardContent>
        </Card>

        <Card variant="elevated">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#94a3b8]">
              <span className="inline-flex items-center gap-1">
                <span>Unsuccessful Runs</span>
                <Tooltip content="Combined count of failed, timed out, and limit-reached runs. Cancelled runs are shown separately.">
                  <button
                    type="button"
                    aria-label="What counts as unsuccessful runs"
                    className="text-[#64748b] hover:text-[#cbd5e1] cursor-help"
                  >
                    <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </Tooltip>
              </span>
              <XCircle className="h-4 w-4 text-[#f43f5e]" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-semibold text-[#f8fafc] tabular-nums">
              {kpis.failedExecutions.toLocaleString()}
            </div>
            <p className="text-xs text-[#94a3b8]">
              {kpis.cancelledExecutions.toLocaleString()} cancelled ·{' '}
              {kpis.successfulExecutions.toLocaleString()} completed
            </p>
          </CardContent>
        </Card>

        <Card variant="elevated">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#94a3b8]">
              <span className="inline-flex items-center gap-1">
                <span>Average Time Taken</span>
                <Tooltip content="Mean duration across executions that have recorded timing data.">
                  <button
                    type="button"
                    aria-label="How average time taken is calculated"
                    className="text-[#64748b] hover:text-[#cbd5e1] cursor-help"
                  >
                    <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </Tooltip>
              </span>
              <Clock className="h-4 w-4 text-[#38bdf8]" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-semibold text-[#f8fafc] tabular-nums">
              {formatDuration(kpis.averageDurationMs)}
            </div>
            <p className="text-xs text-[#94a3b8]">
              {kpis.averageDurationMs !== null
                ? 'Mean recorded execution duration'
                : 'No timed executions recorded'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Detailed Status Counters Strip */}
      <Card>
        <CardContent className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-[#cbd5e1]">
            <Activity className="h-3.5 w-3.5 text-[#818cf8]" aria-hidden="true" />
            <span>Status Breakdown</span>
            <span className="text-[#64748b]">·</span>
            <span className="text-[#94a3b8]">
              {kpis.inProgressExecutions.toLocaleString()} in progress
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-2.5 py-1">
              <StatusIndicator status="completed" label="Completed" variant="inline" />
              <span className="font-mono font-semibold text-[#f8fafc] tabular-nums">
                {kpis.successfulExecutions.toLocaleString()}
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-2.5 py-1">
              <StatusIndicator status="running" label="Running" variant="inline" />
              <span className="font-mono font-semibold text-[#f8fafc] tabular-nums">
                {kpis.runningCount.toLocaleString()}
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-2.5 py-1">
              <StatusIndicator status="queued" label="Queued" variant="inline" />
              <span className="font-mono font-semibold text-[#f8fafc] tabular-nums">
                {kpis.queuedCount.toLocaleString()}
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-2.5 py-1">
              <StatusIndicator status="failed" label="Failed" variant="inline" />
              <span className="font-mono font-semibold text-[#f8fafc] tabular-nums">
                {kpis.rawFailedCount.toLocaleString()}
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-2.5 py-1">
              <StatusIndicator status="timed_out" label="Timed Out" variant="inline" />
              <span className="font-mono font-semibold text-[#f8fafc] tabular-nums">
                {kpis.timedOutCount.toLocaleString()}
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-2.5 py-1">
              <StatusIndicator status="budget_exhausted" label="Limit Reached" variant="inline" />
              <span className="font-mono font-semibold text-[#f8fafc] tabular-nums">
                {kpis.budgetExhaustedCount.toLocaleString()}
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-2.5 py-1">
              <StatusIndicator status="cancelled" label="Cancelled" variant="inline" />
              <span className="font-mono font-semibold text-[#f8fafc] tabular-nums">
                {kpis.cancelledExecutions.toLocaleString()}
              </span>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
