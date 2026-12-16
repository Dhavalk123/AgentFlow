import { useMemo, useState } from 'react';
import { ArrowUpRight, PlayCircle, StopCircle, Workflow } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useCancelWorkflowRun, useWorkflowRuns } from '../../hooks/useWorkflowRuns';
import {
  describeFriendlyBackendError,
  formatDuration,
  formatTimestamp,
  getExecutionStatusInfo,
} from '../../lib/executionUtils';
import type { WorkflowRunCancelResponse, WorkflowRunSummarySchema } from '../../types/api';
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
  Modal,
  Skeleton,
  StatusIndicator,
} from '../ui';

export function ActiveWorkflowRunsCard() {
  const runningQuery = useWorkflowRuns({ status: 'running', limit: 20 });
  const queuedQuery = useWorkflowRuns({ status: 'queued', limit: 20 });
  const cancelMutation = useCancelWorkflowRun();

  const [confirmTarget, setConfirmTarget] = useState<WorkflowRunSummarySchema | null>(null);
  const [cancelFeedback, setCancelFeedback] = useState<{
    tone: 'success' | 'info' | 'warning' | 'error';
    message: string;
  } | null>(null);

  const activeRuns = useMemo(() => {
    const byId = new Map<string, WorkflowRunSummarySchema>();
    for (const run of runningQuery.data?.runs ?? []) {
      byId.set(run.id, run);
    }
    for (const run of queuedQuery.data?.runs ?? []) {
      byId.set(run.id, run);
    }
    return Array.from(byId.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }, [runningQuery.data, queuedQuery.data]);

  const isInitialLoading =
    (runningQuery.isPending && !runningQuery.data) ||
    (queuedQuery.isPending && !queuedQuery.data);
  const firstError = runningQuery.error ?? queuedQuery.error;
  const hasErrorWithoutData =
    Boolean(firstError) && !runningQuery.data && !queuedQuery.data;

  const handleConfirmCancel = async () => {
    if (!confirmTarget) {
      return;
    }
    const targetId = confirmTarget.id;
    setCancelFeedback(null);
    try {
      const res: WorkflowRunCancelResponse = await cancelMutation.mutateAsync(targetId);
      setConfirmTarget(null);
      if (res.status === 'cancelled') {
        setCancelFeedback({
          tone: 'success',
          message: 'Cancellation confirmed by the backend server.',
        });
      } else if (res.status === 'running' || res.status === 'queued') {
        setCancelFeedback({
          tone: 'info',
          message:
            'Cancellation requested. Waiting for the active workflow step to finish or stop.',
        });
      } else {
        setCancelFeedback({
          tone: 'warning',
          message: `This workflow reached "${res.status}" before cancellation could stop it.`,
        });
      }
    } catch (err) {
      setConfirmTarget(null);
      const friendly = describeFriendlyBackendError(err, 'Workflow cancellation');
      setCancelFeedback({
        tone: 'error',
        message: `${friendly.friendlyMessage} (${friendly.technicalDetail})`,
      });
    }
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <PlayCircle className="h-4 w-4 text-[#38bdf8]" aria-hidden="true" />
              <span>Active Workflows</span>
              <InfoHelp topicId="activeWorkflows" />
              {activeRuns.length > 0 ? (
                <StatusIndicator
                  status="running"
                  label={`${activeRuns.length} active`}
                />
              ) : null}
            </CardTitle>
            <CardDescription>
              Currently queued and running background workflows (auto-updates while active).
            </CardDescription>
          </div>
          <Link
            to="/workflows"
            className={buttonStyles({ variant: 'ghost', size: 'sm' })}
          >
            <span>Workflow Studio</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </CardHeader>

        <CardContent className="space-y-3">
          {cancelFeedback ? (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-md border border-[rgba(148,163,184,0.2)] bg-[#131c31] px-3 py-2 text-xs text-[#e2e8f0]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <StatusIndicator
                  status={cancelFeedback.tone}
                  label={cancelFeedback.tone}
                  showDot
                />
                <span>{cancelFeedback.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setCancelFeedback(null)}
                className="text-[#94a3b8] hover:text-[#f8fafc] text-xs cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          ) : null}

          {isInitialLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : null}

          {hasErrorWithoutData ? (
            <FriendlyErrorCard
              error={firstError}
              resourceLabel="Active workflows"
              onRetry={() => {
                void runningQuery.refetch();
                void queuedQuery.refetch();
              }}
            />
          ) : null}

          {!isInitialLoading && !hasErrorWithoutData && activeRuns.length === 0 ? (
            <EmptyState
              icon={<Workflow className="h-5 w-5" aria-hidden="true" />}
              title="No workflows running right now"
              description="Background workflows submitted from Workflow Studio or the API will appear here with live status and cancellation controls."
            />
          ) : null}

          {activeRuns.length > 0 ? (
            <div className="space-y-2.5">
              {activeRuns.map((run) => {
                const statusInfo = getExecutionStatusInfo(run.status);
                const isCancelRequested = Boolean(run.cancelRequestedAt);

                return (
                  <div
                    key={run.id}
                    className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#131c31] p-3.5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#f8fafc] truncate">
                          {run.workflowName}
                        </span>
                        <StatusIndicator
                          status={statusInfo.tone}
                          label={statusInfo.label}
                        />
                        {isCancelRequested ? (
                          <StatusIndicator
                            status="warning"
                            label="Cancellation requested"
                            showDot={false}
                          />
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#94a3b8]">
                        <span>
                          Current step:{' '}
                          <code className="font-mono text-[#e2e8f0]">
                            {run.currentNodeId ?? (run.status === 'queued' ? 'Waiting in queue' : '—')}
                          </code>
                        </span>
                        <span>
                          Steps completed:{' '}
                          <strong className="font-mono text-[#e2e8f0]">
                            {run.executedNodes}
                          </strong>
                        </span>
                        <span>Queue wait: {formatDuration(run.queueWaitMs)}</span>
                        <span>Duration: {formatDuration(run.durationMs)}</span>
                        <span>Created: {formatTimestamp(run.createdAt)}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Link
                        to={`/workflows/runs/${run.id}`}
                        className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                      >
                        <span>Monitor</span>
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={isCancelRequested}
                        loading={
                          cancelMutation.isPending && confirmTarget?.id === run.id
                        }
                        onClick={() => setConfirmTarget(run)}
                        leftIcon={<StopCircle className="h-3.5 w-3.5" />}
                      >
                        {isCancelRequested ? 'Stopping…' : 'Cancel'}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Modal
        open={Boolean(confirmTarget)}
        onClose={() => {
          if (!cancelMutation.isPending) {
            setConfirmTarget(null);
          }
        }}
        title="Cancel active workflow run?"
        description="Cooperative cancellation prevents upcoming steps from starting and marks queued runs cancelled immediately."
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={cancelMutation.isPending}
              onClick={() => setConfirmTarget(null)}
            >
              Keep Running
            </Button>
            <Button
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
          <div className="space-y-2 text-xs text-[#cbd5e1]">
            <p>
              Workflow:{' '}
              <strong className="text-[#f8fafc]">{confirmTarget.workflowName}</strong>
            </p>
            <p>
              Current status: <code className="font-mono">{confirmTarget.status}</code>
              {confirmTarget.currentNodeId
                ? ` (step: ${confirmTarget.currentNodeId})`
                : ''}
            </p>
            <p className="text-[#94a3b8]">
              Note: If an external AI request is already in flight on the server, cancellation
              stops downstream workflow steps once that await resolves or cancels.
            </p>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
