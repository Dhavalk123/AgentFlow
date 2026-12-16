import { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Clock,
  Database,
  GitBranch,
  Info,
  RefreshCw,
  StopCircle,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { isWorkflowRunTerminal } from '../api/modules/workflows';
import { AgentSourcesPanel } from '../components/agents/AgentSourcesPanel';
import { AgentTraceViewer } from '../components/agents/AgentTraceViewer';
import { SafeFormattedText } from '../components/agents/SafeFormattedText';
import { FriendlyErrorCard } from '../components/shared/FriendlyErrorCard';
import {
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  InfoHelp,
  JsonViewer,
  Modal,
  PageHeader,
  Skeleton,
  StatusIndicator,
} from '../components/ui';
import { WorkflowCanvas } from '../components/workflows/WorkflowCanvas';
import { useKnowledgeBases } from '../hooks/useKnowledgeBases';
import { useCancelWorkflowRun } from '../hooks/useWorkflowRuns';
import { useWorkflowRunDetail, useWorkflowRunSteps } from '../hooks/useWorkflows';
import {
  describeFriendlyBackendError,
  formatDuration,
  formatFullDateTime,
  formatTimestamp,
  getExecutionStatusInfo,
} from '../lib/executionUtils';
import { getWorkflowSessionSnapshot } from '../lib/workflowSessionStore';
import {
  backendWorkflowToFlow,
  WORKFLOW_NODE_TYPE_META,
} from '../lib/workflowUtils';
import type { WorkflowRunCancelResponse } from '../types/api';

export function WorkflowRunDetailPage() {
  const { runId = '' } = useParams<{ runId: string }>();
  const kbQuery = useKnowledgeBases();
  const detailQuery = useWorkflowRunDetail(runId);
  const stepsQuery = useWorkflowRunSteps(runId, detailQuery.data?.status);
  const cancelMutation = useCancelWorkflowRun();

  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [cancelNotice, setCancelNotice] = useState<{
    tone: 'success' | 'info' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [showRawInput, setShowRawInput] = useState(false);
  const [highlightedRef, setHighlightedRef] = useState<string | null>(null);
  const sourceCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const sessionSnapshot = useMemo(
    () => getWorkflowSessionSnapshot(runId),
    [runId],
  );

  const run = detailQuery.data;
  const steps = stepsQuery.data?.steps ?? [];
  const isTerminal = run ? isWorkflowRunTerminal(run.status) : false;
  const isActive = Boolean(run && !isTerminal);
  const cancelRequested = Boolean(run?.cancelRequestedAt);

  // Build read-only graph status overlay ONLY when current-session snapshot exists
  const overlayFlow = useMemo(() => {
    if (!sessionSnapshot || !run) return null;
    const base = backendWorkflowToFlow(sessionSnapshot.definition);
    const stepByNodeId = new Map(steps.map((s) => [s.nodeId, s]));
    const annotatedNodes = base.nodes.map((node) => {
      const recorded = stepByNodeId.get(node.id);
      let runtimeStatus: NonNullable<typeof node.data.runtimeStatus> = 'unexecuted';
      if (recorded) {
        runtimeStatus = recorded.status;
      } else if (run.currentNodeId === node.id && (run.status === 'running' || run.status === 'queued')) {
        runtimeStatus = 'running';
      }
      return {
        ...node,
        data: {
          ...node.data,
          runtimeStatus,
          selectedBranch: recorded?.selectedBranch ?? null,
        },
      };
    });
    return { nodes: annotatedNodes, edges: base.edges };
  }, [run, sessionSnapshot, steps]);

  const validSourceSet = useMemo(
    () =>
      new Set(
        (run?.sources ?? [])
          .map((s) => s.reference)
          .filter((r): r is string => Boolean(r)),
      ),
    [run?.sources],
  );

  const handleCitationClick = (ref: string) => {
    setHighlightedRef(ref);
    const el = sourceCardRefs.current.get(ref);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      el.focus({ preventScroll: true });
    }
  };

  const handleConfirmCancel = async () => {
    if (!run) return;
    setCancelNotice(null);
    try {
      const res: WorkflowRunCancelResponse = await cancelMutation.mutateAsync(run.id);
      setConfirmCancelOpen(false);
      if (res.status === 'cancelled') {
        setCancelNotice({
          tone: 'success',
          message: 'Cancellation confirmed by the backend server.',
        });
      } else if (res.status === 'running' || res.status === 'queued') {
        setCancelNotice({
          tone: 'info',
          message:
            'Cancellation requested. Waiting for the active step to stop cleanly (polling continues until terminal status).',
        });
      } else {
        setCancelNotice({
          tone: 'warning',
          message: `This workflow reached terminal status "${res.status}" before cancellation could stop it.`,
        });
      }
    } catch (err) {
      setConfirmCancelOpen(false);
      const info = describeFriendlyBackendError(err, 'Workflow cancellation');
      setCancelNotice({
        tone: 'error',
        message: `${info.friendlyMessage} (${info.technicalDetail})`,
      });
    }
  };

  const statusInfo = run ? getExecutionStatusInfo(run.status) : null;
  const kbName = run?.knowledgeBaseId
    ? kbQuery.knowledgeBaseMap.get(run.knowledgeBaseId)?.name ?? run.knowledgeBaseId
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={run ? run.workflowName : 'Workflow Run Monitor'}
        description="Saved workflow run telemetry, cooperative cancellation, step-by-step trace, and cited sources."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/workflows?tab=runs"
              className={buttonStyles({ variant: 'secondary', size: 'sm' })}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>All Workflow Runs</span>
            </Link>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={detailQuery.isFetching || stepsQuery.isFetching}
              onClick={() => {
                void detailQuery.refetch();
                void stepsQuery.refetch();
              }}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Refresh
            </Button>
            {isActive ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={cancelRequested}
                loading={cancelMutation.isPending}
                onClick={() => setConfirmCancelOpen(true)}
                leftIcon={<StopCircle className="h-3.5 w-3.5" />}
              >
                {cancelRequested ? 'Cancellation Requested…' : 'Cancel Run'}
              </Button>
            ) : null}
          </div>
        }
      />

      {/* Run ID & Polling Status Strip */}
      <Card>
        <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs text-[#94a3b8]">
                <span>Run ID:</span>
                <InfoHelp topicId="runId" />
              </span>
              <code className="font-mono text-xs text-[#f8fafc] break-all">{runId || '—'}</code>
              {statusInfo ? <StatusIndicator status={statusInfo.tone} label={statusInfo.label} /> : null}
              {cancelRequested && isActive ? (
                <StatusIndicator status="warning" label="Cancellation Requested" showDot={false} />
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#94a3b8]">
              <span>
                {isActive
                  ? 'Auto-polling backend every 2s until finished…'
                  : isTerminal
                    ? 'Reached finished status — polling stopped.'
                    : 'Waiting for status…'}
              </span>
              {detailQuery.dataUpdatedAt > 0 ? (
                <span>
                  Last updated:{' '}
                  {formatTimestamp(new Date(detailQuery.dataUpdatedAt).toISOString())}
                </span>
              ) : null}
            </div>
          </div>

          {runId ? <CopyButton value={runId} label="Copy Run ID" /> : null}
        </CardContent>
      </Card>

      {cancelNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-[rgba(148,163,184,0.22)] bg-[#131c31] px-4 py-3 text-xs text-[#e2e8f0]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <StatusIndicator status={cancelNotice.tone} showDot />
            <span>{cancelNotice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setCancelNotice(null)}
            className="text-xs text-[#94a3b8] hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Initial Loading / Fatal Error */}
      {detailQuery.isPending && !run ? (
        <div className="space-y-4">
          <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
          <Skeleton className="h-44 w-full" />
        </div>
      ) : null}

      {detailQuery.isError && !run ? (
        <FriendlyErrorCard
          error={detailQuery.error}
          resourceLabel="Workflow run details"
          onRetry={() => {
            void detailQuery.refetch();
          }}
        />
      ) : null}

      {/* Transient Polling Warning when preserving prior data */}
      {detailQuery.isError && run ? (
        <FriendlyErrorCard
          error={detailQuery.error}
          resourceLabel="Latest status poll (showing last known state)"
          onRetry={() => {
            void detailQuery.refetch();
          }}
        />
      ) : null}

      {run ? (
        <>
          {/* Run Error Banner */}
          {run.error ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-[rgba(244,63,94,0.34)] bg-[rgba(244,63,94,0.08)] p-4 text-xs text-[#fecdd3]"
            >
              <AlertTriangle className="h-4 w-4 text-[#f43f5e] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <div className="font-mono text-[11px] text-[#fda4af]">{run.error.code}</div>
                <p>{run.error.message}</p>
              </div>
            </div>
          ) : null}

          {/* Metrics & Timestamps */}
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 text-xs">
            <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] p-3">
              <div className="flex items-center gap-1 text-[#94a3b8]">
                <span>Current Step</span>
                <InfoHelp topicId="currentStep" />
              </div>
              <div className="mt-1 font-mono font-semibold text-[#f8fafc] truncate">
                {run.currentNodeId ?? (isTerminal ? 'Finished' : 'Queued')}
              </div>
            </div>
            <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] p-3">
              <div className="flex items-center gap-1 text-[#94a3b8]">
                <span>Executed Steps</span>
                <InfoHelp topicId="executedSteps" />
              </div>
              <div className="mt-1 font-mono font-semibold text-[#f8fafc]">{run.executedNodes}</div>
            </div>
            <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] p-3">
              <div className="flex items-center gap-1 text-[#94a3b8]">
                <span>Queue Wait Time</span>
                <InfoHelp topicId="queueWaitTime" />
              </div>
              <div className="mt-1 font-mono font-semibold text-[#f8fafc]">
                {run.queueWaitMs !== null && run.queueWaitMs !== undefined
                  ? formatDuration(run.queueWaitMs)
                  : '—'}
              </div>
            </div>
            <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] p-3">
              <div className="flex items-center gap-1 text-[#94a3b8]">
                <span>Execution Duration</span>
                <InfoHelp topicId="executionDuration" />
              </div>
              <div className="mt-1 font-mono font-semibold text-[#f8fafc]">
                {run.durationMs !== null && run.durationMs !== undefined
                  ? formatDuration(run.durationMs)
                  : '—'}
              </div>
            </div>
            <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] p-3">
              <div className="flex items-center gap-1 text-[#94a3b8]">
                <span>Knowledge Base</span>
                <InfoHelp topicId="knowledgeBase" />
              </div>
              <div className="mt-1 flex items-center gap-1 text-[#e2e8f0] truncate">
                {run.knowledgeBaseId ? <Database className="h-3 w-3 shrink-0 text-[#818cf8]" /> : null}
                <span className="truncate">{kbName ?? 'None'}</span>
              </div>
            </div>
            <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] p-3">
              <div className="flex items-center gap-1 text-[#94a3b8]">
                <span>Cited References</span>
                <InfoHelp topicId="citedSources" />
              </div>
              <div className="mt-1 font-mono font-semibold text-[#f8fafc]">
                {run.sourceReferences.length}
              </div>
            </div>
          </div>

          <Card>
            <CardContent className="p-4 grid gap-3 sm:grid-cols-3 text-xs">
              <div>
                <div className="text-[#94a3b8]">Created</div>
                <div className="mt-0.5 text-[#e2e8f0]">{formatFullDateTime(run.createdAt)}</div>
              </div>
              <div>
                <div className="text-[#94a3b8]">Started</div>
                <div className="mt-0.5 text-[#e2e8f0]">
                  {run.startedAt ? formatFullDateTime(run.startedAt) : 'Not yet started'}
                </div>
              </div>
              <div>
                <div className="text-[#94a3b8]">Completed</div>
                <div className="mt-0.5 text-[#e2e8f0]">
                  {run.completedAt ? formatFullDateTime(run.completedAt) : 'In progress'}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Read-Only Visual Execution Overlay (current session only) */}
          <Card>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#818cf8]" aria-hidden="true" />
                  <span>Workflow Execution Graph View</span>
                </CardTitle>
                <CardDescription>
                  {overlayFlow
                    ? 'Current-session read-only graph overlay showing persisted step statuses.'
                    : 'Submitted graph snapshot is unavailable after page reload.'}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {overlayFlow ? (
                <WorkflowCanvas
                  nodes={overlayFlow.nodes}
                  edges={overlayFlow.edges}
                  readOnly
                  heightClassName="h-[340px]"
                />
              ) : (
                <div className="flex items-start gap-2.5 rounded-lg border border-[rgba(148,163,184,0.2)] bg-[#0b1120] p-4 text-xs text-[#94a3b8]">
                  <Info className="h-4 w-4 text-[#818cf8] shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="leading-relaxed">
                    The backend persists run summaries and step execution records rather than
                    returning the full workflow DAG definition over the API. The persisted
                    Execution Timeline below is the authoritative record for this run.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Persisted Execution Timeline */}
          <Card variant="elevated">
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <span>Persisted Execution Timeline</span>
                  <InfoHelp topicId="executionTrace" />
                </CardTitle>
                <CardDescription>
                  Ordered step records saved by the backend workflow engine (`GET
                  /api/workflows/runs/{'{runId}'}/steps`).
                </CardDescription>
              </div>
              <StatusIndicator
                status="accent"
                label={`${stepsQuery.data?.totalSteps ?? steps.length} recorded`}
                showDot={false}
              />
            </CardHeader>
            <CardContent className="space-y-3">
              {stepsQuery.isError ? (
                <FriendlyErrorCard
                  error={stepsQuery.error}
                  resourceLabel="Workflow execution steps"
                  onRetry={() => {
                    void stepsQuery.refetch();
                  }}
                />
              ) : null}

              {steps.length === 0 && !stepsQuery.isPending ? (
                <div className="rounded-lg border border-dashed border-[rgba(148,163,184,0.2)] bg-[#0b1120]/50 p-4 text-xs text-[#94a3b8]">
                  {run.status === 'queued'
                    ? 'Run is queued — step records will appear as soon as worker execution begins.'
                    : 'No step execution records were persisted for this run.'}
                </div>
              ) : null}

              {steps.map((step) => {
                const open = Boolean(expandedSteps[step.id]);
                const typeMeta = WORKFLOW_NODE_TYPE_META[step.nodeType];
                const stepStatus = getExecutionStatusInfo(step.status);

                return (
                  <div
                    key={step.id}
                    className="rounded-lg border border-[rgba(148,163,184,0.18)] bg-[#0b1120] p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="rounded bg-[#131c31] border border-[rgba(148,163,184,0.2)] px-2 py-0.5 font-mono text-[11px] text-[#cbd5e1]">
                          Seq #{step.executionSequence}
                        </span>
                        <span className="font-mono font-semibold text-[#f8fafc]">{step.nodeId}</span>
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] ${typeMeta.badgeClass}`}>
                          {typeMeta.label}
                        </span>
                        <StatusIndicator status={stepStatus.tone} label={stepStatus.label} />
                        {step.selectedBranch ? (
                          <span className="inline-flex items-center gap-1 rounded border border-[rgba(167,139,250,0.3)] bg-[rgba(167,139,250,0.12)] px-1.5 py-0.5 font-mono text-[10px] text-[#ddd6fe]">
                            <GitBranch className="h-3 w-3" />
                            Selected branch: {step.selectedBranch}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#94a3b8]">
                          <Clock className="h-3 w-3" />
                          {step.durationMs !== null && step.durationMs !== undefined
                            ? formatDuration(step.durationMs)
                            : 'Running…'}
                        </span>
                        <span className="text-[11px] text-[#94a3b8]">
                          Attempts: <strong className="font-mono text-[#e2e8f0]">{step.attemptCount}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                          }
                          aria-expanded={open}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
                        >
                          {open ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          <span>{open ? 'Hide Details' : 'Details'}</span>
                        </button>
                      </div>
                    </div>

                    {step.outputSummary ? (
                      <div className="rounded border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2 text-[11px] text-[#cbd5e1] break-words">
                        {step.outputSummary}
                      </div>
                    ) : null}

                    {step.error ? (
                      <div className="rounded border border-[rgba(244,63,94,0.3)] bg-[rgba(244,63,94,0.08)] px-3 py-2 text-[11px] text-[#fecdd3]">
                        <span className="font-mono text-[#fda4af] mr-1.5">{step.error.code}:</span>
                        {step.error.message}
                      </div>
                    ) : null}

                    {open ? (
                      <div className="space-y-3 border-t border-[rgba(148,163,184,0.14)] pt-2.5">
                        <div className="grid gap-2 sm:grid-cols-2 text-[11px] text-[#94a3b8]">
                          <div>Started: {formatFullDateTime(step.startedAt)}</div>
                          <div>
                            Completed:{' '}
                            {step.completedAt ? formatFullDateTime(step.completedAt) : 'In progress'}
                          </div>
                        </div>

                        {step.inputSummary ? (
                          <div className="space-y-1">
                            <div className="text-[11px] font-semibold text-[#cbd5e1]">
                              Input Summary (Redacted)
                            </div>
                            <div className="rounded bg-[#0f172a] border border-[rgba(148,163,184,0.14)] p-2 font-mono text-[11px] text-[#cbd5e1] break-all">
                              {step.inputSummary}
                            </div>
                          </div>
                        ) : null}

                        {step.agentMetadata ? (
                          <div className="space-y-2 rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-[#e2e8f0]">
                                Nested {step.nodeType === 'agent_team' ? 'Team' : 'Agent'} Trace
                              </span>
                              <div className="flex flex-wrap gap-3 text-[#94a3b8]">
                                <span>Status: {step.agentMetadata.status ?? '—'}</span>
                                <span>Model: {step.agentMetadata.model ?? '—'}</span>
                                <span>Steps: {step.agentMetadata.stepsExecuted ?? 0}</span>
                                <span>Tool Calls: {step.agentMetadata.totalToolCalls ?? 0}</span>
                              </div>
                            </div>
                            <p className="text-[11px] text-[#64748b]">
                              Note: Persistent workflow step logs store flattened bounded trace
                              summaries.
                            </p>
                            <AgentTraceViewer trace={step.agentMetadata.trace} />
                          </div>
                        ) : null}

                        <JsonViewer data={step} title={`Persisted Step #${step.executionSequence} JSON`} />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </CardContent>
          </Card>

          {/* Final Output & Citations */}
          {run.finalOutput ? (
            <Card variant="elevated">
              <CardHeader>
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <span>Final Output</span>
                    <InfoHelp topicId="finalOutput" />
                  </CardTitle>
                  <CardDescription>Resolved output returned by the terminal workflow step.</CardDescription>
                </div>
                <CopyButton
                  value={JSON.stringify(run.finalOutput, null, 2)}
                  label="Copy Output"
                />
              </CardHeader>
              <CardContent className="space-y-4">
                {Object.entries(run.finalOutput).map(([k, v]) => {
                  if (k === 'sources' || k === 'sourceReferences') return null;
                  if (typeof v === 'string' && v.trim()) {
                    return (
                      <div
                        key={k}
                        className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0b1120] p-3.5 space-y-1.5"
                      >
                        <div className="font-mono text-[11px] font-semibold text-[#6ee7b7]">{k}</div>
                        <SafeFormattedText
                          text={v}
                          validReferences={validSourceSet}
                          onCitationClick={handleCitationClick}
                        />
                      </div>
                    );
                  }
                  return null;
                })}
                <JsonViewer data={run.finalOutput} title="Final Output JSON" />
              </CardContent>
            </Card>
          ) : null}

          <AgentSourcesPanel
            sources={run.sources}
            sourceReferences={run.sourceReferences}
            highlightedReference={highlightedRef}
            setCardRef={(ref, el) => {
              if (el) sourceCardRefs.current.set(ref, el);
              else sourceCardRefs.current.delete(ref);
            }}
          />

          {/* Safe Input Metadata & Activity History Link */}
          <Card>
            <CardContent className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowRawInput((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
                >
                  {showRawInput ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {showRawInput ? 'Hide Saved Input Metadata' : 'Inspect Saved Input Metadata'}
                  </span>
                </button>
                <Link
                  to="/executions"
                  className={buttonStyles({ variant: 'ghost', size: 'sm' })}
                >
                  Open Activity History
                </Link>
              </div>
              {showRawInput ? (
                <JsonViewer
                  data={run.inputMetadata}
                  title="Persisted Input Metadata (Redacted Summary)"
                />
              ) : null}
            </CardContent>
          </Card>
        </>
      ) : null}

      {/* Cancellation Confirmation Modal */}
      <Modal
        open={confirmCancelOpen}
        onClose={() => {
          if (!cancelMutation.isPending) setConfirmCancelOpen(false);
        }}
        title="Cancel Persistent Workflow Run?"
        description="Queued runs cancel immediately. Active steps stop cooperatively after the in-progress AI or tool request finishes."
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={cancelMutation.isPending}
              onClick={() => setConfirmCancelOpen(false)}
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
              Confirm Cancellation
            </Button>
          </>
        }
      >
        <div className="rounded-md border border-[rgba(148,163,184,0.18)] bg-[#0b1120] p-3 text-xs space-y-1">
          <div className="font-semibold text-[#f8fafc]">{run?.workflowName}</div>
          <div className="font-mono text-[11px] text-[#94a3b8]">{runId}</div>
        </div>
      </Modal>
    </div>
  );
}

export default WorkflowRunDetailPage;
