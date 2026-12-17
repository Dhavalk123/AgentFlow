import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  RefreshCw,
  Search,
  StopCircle,
  Workflow,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useKnowledgeBases } from '../../hooks/useKnowledgeBases';
import { useCancelWorkflowRun, useWorkflowRuns } from '../../hooks/useWorkflowRuns';
import {
  describeFriendlyBackendError,
  formatDuration,
  formatTimestamp,
  getExecutionStatusInfo,
} from '../../lib/executionUtils';
import type {
  WorkflowRunCancelResponse,
  WorkflowRunStatus,
  WorkflowRunSummarySchema,
} from '../../types/api';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  InfoHelp,
  Input,
  Modal,
  Select,
  Skeleton,
  StatusIndicator,
} from '../ui';

const RUN_STATUS_OPTIONS: Array<{ value: WorkflowRunStatus | ''; label: string }> = [
  { value: '', label: 'All statuses' },
  { value: 'queued', label: 'Queued' },
  { value: 'running', label: 'Running' },
  { value: 'completed', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
  { value: 'timed_out', label: 'Timed Out' },
  { value: 'cancelled', label: 'Cancelled' },
];

export function WorkflowRunsTab() {
  const kbQuery = useKnowledgeBases();
  const [statusFilter, setStatusFilter] = useState<WorkflowRunStatus | ''>('');
  const [limit, setLimit] = useState(20);
  const [offset, setOffset] = useState(0);
  const [clientFilter, setClientFilter] = useState('');

  const runsQuery = useWorkflowRuns({
    limit,
    offset,
    ...(statusFilter ? { status: statusFilter } : {}),
  });
  const cancelMutation = useCancelWorkflowRun();

  const [confirmTarget, setConfirmTarget] = useState<WorkflowRunSummarySchema | null>(null);
  const [cancelFeedback, setCancelFeedback] = useState<{
    tone: 'success' | 'info' | 'warning' | 'error';
    message: string;
  } | null>(null);

  const runs = runsQuery.data?.runs ?? [];
  const total = runsQuery.data?.total ?? 0;

  const filteredRuns = useMemo(() => {
    const q = clientFilter.trim().toLowerCase();
    if (!q) return runs;
    return runs.filter((run) => {
      const kbName = run.knowledgeBaseId
        ? (kbQuery.knowledgeBaseMap.get(run.knowledgeBaseId)?.name ?? run.knowledgeBaseId).toLowerCase()
        : '';
      return (
        run.workflowName.toLowerCase().includes(q) ||
        run.id.toLowerCase().includes(q) ||
        kbName.includes(q)
      );
    });
  }, [clientFilter, kbQuery.knowledgeBaseMap, runs]);

  const handleConfirmCancel = async () => {
    if (!confirmTarget) return;
    const id = confirmTarget.id;
    setCancelFeedback(null);
    try {
      const res: WorkflowRunCancelResponse = await cancelMutation.mutateAsync(id);
      setConfirmTarget(null);
      if (res.status === 'cancelled') {
        setCancelFeedback({
          tone: 'success',
          message: `Run ${id.slice(0, 8)}… cancelled cleanly on the server.`,
        });
      } else if (res.status === 'running' || res.status === 'queued') {
        setCancelFeedback({
          tone: 'info',
          message:
            'Cancellation requested. Cooperative stop will take effect after the current step finishes.',
        });
      } else {
        setCancelFeedback({
          tone: 'warning',
          message: `Run already transitioned to terminal status "${res.status}".`,
        });
      }
    } catch (err) {
      setConfirmTarget(null);
      const info = describeFriendlyBackendError(err, 'Cancel workflow run');
      setCancelFeedback({
        tone: 'error',
        message: `${info.friendlyMessage} (${info.technicalDetail})`,
      });
    }
  };

  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(total, offset + runs.length);
  const canPrev = offset > 0;
  const canNext = offset + limit < total;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <Workflow className="h-4 w-4 text-[#635BDB]" aria-hidden="true" />
              <span>Persistent Workflow Runs</span>
              <InfoHelp topicId="backgroundExecution" />
              {runsQuery.data ? (
                <StatusIndicator status="accent" label={`${total} total`} showDot={false} />
              ) : null}
            </CardTitle>
            <CardDescription>
              Saved background workflow runs with live status updates while queued or in progress.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {runsQuery.dataUpdatedAt > 0 ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B]">
                <Clock className="h-3 w-3" aria-hidden="true" />
                <span>Updated {formatTimestamp(new Date(runsQuery.dataUpdatedAt).toISOString())}</span>
              </span>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={runsQuery.isFetching}
              onClick={() => {
                void runsQuery.refetch();
              }}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Refresh
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Server & Loaded-Page Filters */}
          <div className="grid gap-3 md:grid-cols-3">
            <Select
              label="Outcome Status Filter"
              helpTopicId="filteringPagination"
              value={statusFilter}
              options={RUN_STATUS_OPTIONS}
              onChange={(e) => {
                setStatusFilter(e.target.value as WorkflowRunStatus | '');
                setOffset(0);
              }}
            />
            <Select
              label="Runs Per Page"
              value={String(limit)}
              options={[
                { value: '10', label: '10 per page' },
                { value: '20', label: '20 per page' },
                { value: '50', label: '50 per page' },
              ]}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setOffset(0);
              }}
            />
            <div className="space-y-1">
              <Input
                label="Filter Loaded Runs (Current Page)"
                placeholder="Search workflow name, ID, or Knowledge Base…"
                value={clientFilter}
                onChange={(e) => setClientFilter(e.target.value)}
              />
            </div>
          </div>

          {cancelFeedback ? (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs text-[#334155]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <StatusIndicator status={cancelFeedback.tone} showDot />
                <span>{cancelFeedback.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setCancelFeedback(null)}
                className="text-xs text-[#64748B] hover:text-[#1E293B] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          ) : null}

          {runsQuery.isPending && runs.length === 0 ? (
            <div className="space-y-2.5">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : null}

          {runsQuery.isError && runs.length === 0 ? (
            <FriendlyErrorCard
              error={runsQuery.error}
              resourceLabel="Workflow runs"
              onRetry={() => {
                void runsQuery.refetch();
              }}
            />
          ) : null}

          {!runsQuery.isPending && !runsQuery.isError && runs.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" aria-hidden="true" />}
              title="No matching saved workflow runs"
              description={
                statusFilter
                  ? `No runs found with status "${statusFilter}". Try clearing the status filter.`
                  : 'Submit a workflow in "Run in background" mode from the Workflow Builder to track it here.'
              }
            />
          ) : null}

          {filteredRuns.length > 0 ? (
            <div className="space-y-3">
              {filteredRuns.map((run) => {
                const statusInfo = getExecutionStatusInfo(run.status);
                const isActive = run.status === 'queued' || run.status === 'running';
                const cancelRequested = Boolean(run.cancelRequestedAt);
                const kbName = run.knowledgeBaseId
                  ? kbQuery.knowledgeBaseMap.get(run.knowledgeBaseId)?.name ??
                    `${run.knowledgeBaseId.slice(0, 8)}…`
                  : null;

                return (
                  <div
                    key={run.id}
                    className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-xs flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#1E293B] break-words">
                          {run.workflowName}
                        </span>
                        <StatusIndicator status={statusInfo.tone} label={statusInfo.label} />
                        {cancelRequested && isActive ? (
                          <StatusIndicator
                            status="warning"
                            label="Cancellation requested"
                            showDot={false}
                          />
                        ) : null}
                        <code className="rounded bg-[#F0F2F8] border border-[#E2E8F0] px-1.5 py-0.5 font-mono text-[10px] text-[#475569]">
                          {run.id}
                        </code>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#64748B]">
                        <span>
                          Step:{' '}
                          <code className="font-mono text-[#1E293B]">
                            {run.currentNodeId ?? (run.status === 'queued' ? 'Queued' : '—')}
                          </code>
                        </span>
                        <span>
                          Executed steps:{' '}
                          <strong className="font-mono text-[#1E293B]">
                            {run.executedNodes}
                          </strong>
                        </span>
                        <span>Wait: {formatDuration(run.queueWaitMs)}</span>
                        <span>Runtime: {formatDuration(run.durationMs)}</span>
                        <span>KB: {kbName ?? 'None'}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#64748B]">
                        <span>Created: {formatTimestamp(run.createdAt)}</span>
                        {run.startedAt ? (
                          <span>Started: {formatTimestamp(run.startedAt)}</span>
                        ) : null}
                        {run.completedAt ? (
                          <span>Completed: {formatTimestamp(run.completedAt)}</span>
                        ) : null}
                      </div>

                      {run.error ? (
                        <div className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-2.5 py-1.5 text-[11px] text-[#9F1239]">
                          <span className="font-mono font-semibold text-[#BE123C] mr-1.5">
                            {run.error.code}:
                          </span>
                          {run.error.message}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Link
                        to={`/workflows/runs/${run.id}`}
                        className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                      >
                        <span>Open Monitor</span>
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                      {isActive ? (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          disabled={cancelRequested}
                          loading={cancelMutation.isPending && confirmTarget?.id === run.id}
                          onClick={() => setConfirmTarget(run)}
                          leftIcon={<StopCircle className="h-3.5 w-3.5" />}
                        >
                          {cancelRequested ? 'Stopping…' : 'Cancel'}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {total > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0] text-xs text-[#64748B]">
              <span>
                Showing <strong className="text-[#1E293B]">{pageStart}</strong>–
                <strong className="text-[#1E293B]">{pageEnd}</strong> of{' '}
                <strong className="text-[#1E293B]">{total}</strong> runs
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!canPrev || runsQuery.isFetching}
                  onClick={() => setOffset((prev) => Math.max(0, prev - limit))}
                  leftIcon={<ChevronLeft className="h-3.5 w-3.5" />}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!canNext || runsQuery.isFetching}
                  onClick={() => setOffset((prev) => prev + limit)}
                  rightIcon={<ChevronRight className="h-3.5 w-3.5" />}
                >
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Cancellation Confirmation Dialog */}
      <Modal
        open={Boolean(confirmTarget)}
        onClose={() => {
          if (!cancelMutation.isPending) setConfirmTarget(null);
        }}
        title="Cancel Workflow Run?"
        description="Queued runs cancel immediately. Running steps use cooperative cancellation after finishing the active AI/tool call."
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={cancelMutation.isPending}
              onClick={() => setConfirmTarget(null)}
            >
              Keep Running
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={cancelMutation.isPending}
              onClick={() => {
                void handleConfirmCancel();
              }}
            >
              Confirm Cancel
            </Button>
          </>
        }
      >
        {confirmTarget ? (
          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1">
            <div className="font-semibold text-[#1E293B]">{confirmTarget.workflowName}</div>
            <div className="font-mono text-[11px] text-[#64748B]">{confirmTarget.id}</div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
