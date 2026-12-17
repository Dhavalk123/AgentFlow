import { Activity, CheckCircle2, Clock, Database, Layers, XCircle } from 'lucide-react';
import { computeExecutionKpis, formatDuration } from '../../lib/executionUtils';
import type { ExecutionStatsResponse } from '../../types/api';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import { Card, CardContent, InfoHelp, Skeleton, StatusIndicator } from '../ui';

export interface DashboardKpisProps {
  stats: ExecutionStatsResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
  knowledgeBaseCount?: number | null;
  documentCount?: number | null;
}

export function DashboardKpis({
  stats,
  isLoading,
  isError,
  error,
  onRetry,
  knowledgeBaseCount,
  documentCount,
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
  const completedPct =
    kpis.totalExecutions > 0 ? (kpis.successfulExecutions / kpis.totalExecutions) * 100 : 0;
  const inProgressPct =
    kpis.totalExecutions > 0 ? (kpis.inProgressExecutions / kpis.totalExecutions) * 100 : 0;
  const failedPct =
    kpis.totalExecutions > 0 ? (kpis.failedExecutions / kpis.totalExecutions) * 100 : 0;
  const cancelledPct =
    kpis.totalExecutions > 0 ? (kpis.cancelledExecutions / kpis.totalExecutions) * 100 : 0;

  return (
    <div className="space-y-3">
      {/* Primary Metric Cards */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Card variant="elevated" className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#635BDB] via-[#8B5CF6] to-transparent"
          />
          <CardContent className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#64748B]">
              <span className="inline-flex items-center gap-1.5">
                <span>Total Activity</span>
                <InfoHelp topicId="totalExecutions" />
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#DDD6FE] bg-[#EDE9FE] text-[#635BDB]">
                <Layers className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
            <div className="font-mono text-2xl sm:text-[28px] leading-none font-semibold text-[#1E293B] tabular-nums tracking-tight">
              {kpis.totalExecutions.toLocaleString()}
            </div>
            <p className="text-xs text-[#64748B]">
              {kpis.terminalExecutions.toLocaleString()} finished ·{' '}
              {kpis.inProgressExecutions.toLocaleString()} active
            </p>
          </CardContent>
        </Card>

        <Card variant="elevated" className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#059669] via-[#10B981] to-transparent"
          />
          <CardContent className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#64748B]">
              <span className="inline-flex items-center gap-1.5">
                <span>Success Rate</span>
                <InfoHelp
                  topicId="successRate"
                  ariaLabel="How success rate is calculated"
                />
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#A7F3D0] bg-[#D1FAE5] text-[#059669]">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
            <div className="font-mono text-2xl sm:text-[28px] leading-none font-semibold text-[#1E293B] tabular-nums tracking-tight">
              {kpis.successRatePercent !== null ? `${kpis.successRatePercent}%` : '—'}
            </div>
            <p className="text-xs text-[#64748B]">
              {kpis.terminalExecutions > 0
                ? `${kpis.successfulExecutions.toLocaleString()} of ${kpis.terminalExecutions.toLocaleString()} finished succeeded`
                : 'No finished runs yet'}
            </p>
          </CardContent>
        </Card>

        <Card variant="elevated" className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#E11D48] via-[#FB7185] to-transparent"
          />
          <CardContent className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#64748B]">
              <span className="inline-flex items-center gap-1.5">
                <span>Unsuccessful Runs</span>
                <InfoHelp
                  topicId="unsuccessfulExecutions"
                  ariaLabel="What counts as unsuccessful runs"
                />
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#FECDD3] bg-[#FFE4E6] text-[#E11D48]">
                <XCircle className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
            <div className="font-mono text-2xl sm:text-[28px] leading-none font-semibold text-[#1E293B] tabular-nums tracking-tight">
              {kpis.failedExecutions.toLocaleString()}
            </div>
            <p className="text-xs text-[#64748B]">
              {kpis.rawFailedCount.toLocaleString()} failed ·{' '}
              {kpis.timedOutCount.toLocaleString()} timed out ·{' '}
              {kpis.budgetExhaustedCount.toLocaleString()} limit reached
            </p>
          </CardContent>
        </Card>

        <Card variant="elevated" className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#0284C7] via-[#38BDF8] to-transparent"
          />
          <CardContent className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#64748B]">
              <span className="inline-flex items-center gap-1.5">
                <span>Average Time Taken</span>
                <InfoHelp
                  topicId="averageDuration"
                  ariaLabel="How average time taken is calculated"
                />
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#BFDBFE] bg-[#DBEAFE] text-[#0284C7]">
                <Clock className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
            <div className="font-mono text-2xl sm:text-[28px] leading-none font-semibold text-[#1E293B] tabular-nums tracking-tight">
              {formatDuration(kpis.averageDurationMs)}
            </div>
            <p className="text-xs text-[#64748B]">
              {kpis.averageDurationMs !== null
                ? 'Mean recorded execution duration'
                : 'No timed executions recorded'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Compact Status Breakdown & Knowledge Summary Bar */}
      <Card>
        <CardContent className="px-4 py-3 space-y-2.5">
          {kpis.totalExecutions > 0 ? (
            <div
              className="flex h-2 w-full overflow-hidden rounded-full bg-[#F0F2F8]"
              aria-hidden="true"
            >
              {completedPct > 0 ? (
                <div className="bg-[#059669]" style={{ width: `${completedPct}%` }} />
              ) : null}
              {inProgressPct > 0 ? (
                <div className="bg-[#0284C7]" style={{ width: `${inProgressPct}%` }} />
              ) : null}
              {failedPct > 0 ? (
                <div className="bg-[#E11D48]" style={{ width: `${failedPct}%` }} />
              ) : null}
              {cancelledPct > 0 ? (
                <div className="bg-[#94A3B8]" style={{ width: `${cancelledPct}%` }} />
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#334155]">
              <Activity className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
              <span>Status Breakdown</span>
              <InfoHelp topicId="inProgressExecutions" />
              <span className="text-[#CBD5E1]">·</span>
              <span className="text-[#64748B]">
                {kpis.inProgressExecutions.toLocaleString()} in progress
              </span>
              {typeof knowledgeBaseCount === 'number' ? (
                <>
                  <span className="text-[#CBD5E1]">·</span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#BFDBFE] bg-[#DBEAFE]/60 px-2 py-0.5 text-[11px] text-[#1E40AF]">
                    <Database className="h-3 w-3" aria-hidden="true" />
                    <span className="font-mono font-semibold text-[#1E3A8A]">
                      {knowledgeBaseCount.toLocaleString()}
                    </span>{' '}
                    <span>
                      {knowledgeBaseCount === 1 ? 'Knowledge Base' : 'Knowledge Bases'}
                      {typeof documentCount === 'number'
                        ? ` (${documentCount.toLocaleString()} ${documentCount === 1 ? 'doc' : 'docs'})`
                        : ''}
                    </span>
                  </span>
                </>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              <div className="inline-flex items-center gap-1.5">
                <StatusIndicator status="completed" label="Completed" variant="inline" />
                <span className="font-mono font-semibold text-[#1E293B] tabular-nums">
                  {kpis.successfulExecutions.toLocaleString()}
                </span>
              </div>

              <div className="inline-flex items-center gap-1.5">
                <StatusIndicator status="running" label="Running" variant="inline" />
                <span className="font-mono font-semibold text-[#1E293B] tabular-nums">
                  {kpis.runningCount.toLocaleString()}
                </span>
              </div>

              <div className="inline-flex items-center gap-1.5">
                <StatusIndicator status="queued" label="Queued" variant="inline" />
                <span className="font-mono font-semibold text-[#1E293B] tabular-nums">
                  {kpis.queuedCount.toLocaleString()}
                </span>
              </div>

              <div className="inline-flex items-center gap-1.5">
                <StatusIndicator status="failed" label="Failed" variant="inline" />
                <span className="font-mono font-semibold text-[#1E293B] tabular-nums">
                  {kpis.rawFailedCount.toLocaleString()}
                </span>
              </div>

              <div className="inline-flex items-center gap-1.5">
                <StatusIndicator status="timed_out" label="Timed Out" variant="inline" />
                <span className="font-mono font-semibold text-[#1E293B] tabular-nums">
                  {kpis.timedOutCount.toLocaleString()}
                </span>
              </div>

              <div className="inline-flex items-center gap-1.5">
                <StatusIndicator status="budget_exhausted" label="Limit Reached" variant="inline" />
                <span className="font-mono font-semibold text-[#1E293B] tabular-nums">
                  {kpis.budgetExhaustedCount.toLocaleString()}
                </span>
              </div>

              <div className="inline-flex items-center gap-1.5">
                <StatusIndicator status="cancelled" label="Cancelled" variant="inline" />
                <span className="font-mono font-semibold text-[#1E293B] tabular-nums">
                  {kpis.cancelledExecutions.toLocaleString()}
                </span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
