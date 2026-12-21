import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Clock,
  Database,
  GitBranch,
  Info,
  RefreshCw,
  StopCircle,
  Workflow,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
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
import { useOptionalAuth } from '../context/AuthContext';

const LazyWorkflowCanvas = lazy(() =>
  import('../components/workflows/WorkflowCanvas').then((m) => ({
    default: m.WorkflowCanvas,
  })),
);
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
import { savePendingWorkflowTransfer } from '../lib/workflowTransferStore';
import {
  backendWorkflowToFlow,
  WORKFLOW_NODE_TYPE_META,
} from '../lib/workflowUtils';
import type { WorkflowDefinitionSchema, WorkflowRunCancelResponse } from '../types/api';

export function WorkflowRunDetailPage() {
  const { runId = '' } = useParams<{ runId: string }>();
  const navigate = useNavigate();
  const auth = useOptionalAuth();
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
  const [showRawRunJson, setShowRawRunJson] = useState(false);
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

  const effectiveDefinition: WorkflowDefinitionSchema | null =
    sessionSnapshot?.definition ?? run?.workflowDefinition ?? null;

  const handleOpenInStudio = () => {
    if (!effectiveDefinition || !run) return;
    const copyDef: WorkflowDefinitionSchema = structuredClone(effectiveDefinition);
    savePendingWorkflowTransfer(
      copyDef,
      `Historical Run "${run.workflowName}"`,
      auth?.user?.id,
    );
    navigate('/workflows?from=history');
  };

  // Reconstruct read-only graph status overlay from session snapshot or persisted backend definition
  const overlayFlow = useMemo(() => {
    if (!effectiveDefinition || !run) return null;
    const base = backendWorkflowToFlow(effectiveDefinition);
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
  }, [effectiveDefinition, run, steps]);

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
            {effectiveDefinition ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleOpenInStudio}
                leftIcon={<Workflow className="h-3.5 w-3.5 text-[#635BDB]" />}
              >
                Open in Workflow Studio
              </Button>
            ) : null}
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

      {/* Unified Run Identity & Polling Strip */}
      <Card variant="elevated">
        <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs text-[#64748B]">
                <span>Run ID:</span>
                <InfoHelp topicId="runId" />
              </span>
              <code className="font-mono text-xs font-medium text-[#1E293B] break-all">{runId || '—'}</code>
              {statusInfo ? <StatusIndicator status={statusInfo.tone} label={statusInfo.label} /> : null}
              {cancelRequested && isActive ? (
                <StatusIndicator status="warning" label="Cancellation Requested" showDot={false} />
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#64748B]">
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
          className="flex items-center justify-between gap-3 rounded-xl border border-[#CBD5E1] bg-[#FFFFFF] px-4 py-3 text-xs text-[#334155] shadow-xs"
        >
          <div className="flex items-center gap-2 min-w-0">
            <StatusIndicator status={cancelNotice.tone} showDot />
            <span>{cancelNotice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setCancelNotice(null)}
            className="text-xs text-[#64748B] hover:text-[#1E293B] cursor-pointer"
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

      {run ? (() => {
        const finalOutputSection = run.finalOutput ? (
          <Card variant="elevated">
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <span>Final Output</span>
                  <InfoHelp topicId="finalOutput" />
                </CardTitle>
                <CardDescription>
                  Resolved output returned by the terminal workflow step.
                </CardDescription>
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
                      className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-1.5"
                    >
                      <div className="font-mono text-[11px] font-semibold text-[#047857]">{k}</div>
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
        ) : null;

        const sourcesSection = (
          <AgentSourcesPanel
            sources={run.sources}
            sourceReferences={run.sourceReferences}
            highlightedReference={highlightedRef}
            setCardRef={(ref, el) => {
              if (el) sourceCardRefs.current.set(ref, el);
              else sourceCardRefs.current.delete(ref);
            }}
          />
        );

        const nextActionsSection = isTerminal ? (
          <Card>
            <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5 text-xs">
                <div className="font-semibold text-[#1E293B]">Next Steps</div>
                <p className="text-[#64748B]">
                  Continue working with these results in Workflow Studio, Knowledge Bases, or Activity History.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {effectiveDefinition ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleOpenInStudio}
                    leftIcon={<Workflow className="h-3.5 w-3.5" />}
                  >
                    Open in Workflow Studio
                  </Button>
                ) : (
                  <Link
                    to={
                      run.knowledgeBaseId
                        ? `/workflows?kbId=${encodeURIComponent(run.knowledgeBaseId)}`
                        : '/workflows'
                    }
                    className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                  >
                    <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open Workflow Studio</span>
                  </Link>
                )}
                {run.knowledgeBaseId ? (
                  <Link
                    to={`/knowledge-bases/${encodeURIComponent(run.knowledgeBaseId)}?tab=ask`}
                    className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                  >
                    <Database className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Ask Knowledge Base</span>
                  </Link>
                ) : null}
                <Link
                  to="/executions"
                  className={buttonStyles({ variant: 'ghost', size: 'sm' })}
                >
                  <span>Open Activity History</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </CardContent>
          </Card>
        ) : null;

        const graphSection = (
          <Card>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#635BDB]" aria-hidden="true" />
                  <span>Workflow Execution Graph View</span>
                </CardTitle>
                <CardDescription>
                  {overlayFlow
                    ? sessionSnapshot
                      ? 'Read-only graph overlay showing persisted step statuses.'
                      : 'Reconstructed read-only graph from the saved workflow snapshot showing persisted step statuses.'
                    : 'Workflow graph definition is unavailable for this legacy run.'}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {overlayFlow ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
                    <span className="font-medium text-[#334155]">Graph Status Legend:</span>
                    <span className="rounded border border-[#A7F3D0] bg-[#D1FAE5] px-1.5 py-0.5 font-medium text-[#065F46]">
                      Completed
                    </span>
                    <span className="rounded border border-[#BFDBFE] bg-[#DBEAFE] px-1.5 py-0.5 font-medium text-[#1E40AF]">
                      Running
                    </span>
                    <span className="rounded border border-[#FECDD3] bg-[#FFE4E6] px-1.5 py-0.5 font-medium text-[#BE123C]">
                      Failed
                    </span>
                    <span className="rounded border border-[#FED7AA] bg-[#FFEDD5] px-1.5 py-0.5 font-medium text-[#9A3412]">
                      Timed Out
                    </span>
                    <span className="rounded border border-[#E2E8F0] bg-[#F0F2F8] px-1.5 py-0.5 font-medium text-[#475569]">
                      Cancelled
                    </span>
                    <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 font-medium text-[#64748B]">
                      Not Run
                    </span>
                  </div>
                  <Suspense fallback={<Skeleton className="h-[340px] w-full" />}>
                    <LazyWorkflowCanvas
                      nodes={overlayFlow.nodes}
                      edges={overlayFlow.edges}
                      readOnly
                      heightClassName="h-[340px]"
                    />
                  </Suspense>
                </>
              ) : (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs text-[#475569]">
                  <Info className="h-4 w-4 text-[#635BDB] shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="leading-relaxed">
                    A reusable workflow definition snapshot was not available for this run record.
                    The persisted Execution Timeline below remains the authoritative trace.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        );

        const timelineSection = (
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
                <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-4 text-xs text-[#64748B]">
                  {run.status === 'queued'
                    ? 'Run is queued — step records will appear as soon as worker execution begins.'
                    : 'No step execution records were persisted for this run.'}
                </div>
              ) : null}

              {steps.map((step, idx) => {
                const open = Boolean(expandedSteps[step.id]);
                const typeMeta = WORKFLOW_NODE_TYPE_META[step.nodeType];
                const stepStatus = getExecutionStatusInfo(step.status);
                const dotColor =
                  step.status === 'completed'
                    ? 'bg-[#059669] border-[#A7F3D0]'
                    : step.status === 'failed'
                      ? 'bg-[#E11D48] border-[#FECDD3]'
                      : step.status === 'timed_out'
                        ? 'bg-[#D97706] border-[#FED7AA]'
                        : step.status === 'running'
                          ? 'bg-[#0284C7] border-[#BFDBFE]'
                          : 'bg-[#94A3B8] border-[#E2E8F0]';

                return (
                  <div key={step.id} className="relative pl-6">
                    {idx < steps.length - 1 ? (
                      <span
                        aria-hidden="true"
                        className="absolute left-[9px] top-5 bottom-[-14px] w-[2px] bg-[#E2E8F0]"
                      />
                    ) : null}
                    <span
                      aria-hidden="true"
                      className={`absolute left-[3px] top-4 h-3.5 w-3.5 rounded-full border-2 ${dotColor}`}
                    />
                    <div
                      className={`rounded-xl border bg-[#FFFFFF] p-3.5 space-y-2 text-xs shadow-xs ${
                        step.status === 'failed'
                          ? 'border-[#FECDD3]'
                          : step.status === 'running'
                            ? 'border-[#BFDBFE]'
                            : 'border-[#E2E8F0]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="rounded bg-[#F0F2F8] border border-[#E2E8F0] px-2 py-0.5 font-mono text-[11px] font-medium text-[#334155]">
                            Seq #{step.executionSequence}
                          </span>
                          <span className="font-mono font-semibold text-[#1E293B]">{step.nodeId}</span>
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] ${typeMeta.badgeClass}`}>
                            {typeMeta.label}
                          </span>
                          <StatusIndicator status={stepStatus.tone} label={stepStatus.label} />
                          {step.selectedBranch ? (
                            <span className="inline-flex items-center gap-1 rounded border border-[#DDD6FE] bg-[#EDE9FE] px-1.5 py-0.5 font-mono text-[10px] text-[#5B21B6]">
                              <GitBranch className="h-3 w-3" />
                              Selected branch: {step.selectedBranch}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#64748B]">
                            <Clock className="h-3 w-3" />
                            {step.durationMs !== null && step.durationMs !== undefined
                              ? formatDuration(step.durationMs)
                              : 'Running…'}
                          </span>
                          <span className="text-[11px] text-[#64748B]">
                            Attempts: <strong className="font-mono text-[#1E293B]">{step.attemptCount}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                            }
                            aria-expanded={open}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer"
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
                        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11px] text-[#334155] break-words">
                          {step.outputSummary}
                        </div>
                      ) : null}

                      {step.error ? (
                        <div className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-[11px] text-[#9F1239]">
                          <span className="font-mono font-semibold text-[#BE123C] mr-1.5">{step.error.code}:</span>
                          {step.error.message}
                        </div>
                      ) : null}

                      {open ? (
                        <div className="space-y-3 border-t border-[#E2E8F0] pt-2.5">
                          <div className="grid gap-2 sm:grid-cols-2 text-[11px] text-[#64748B]">
                            <div>Started: {formatFullDateTime(step.startedAt)}</div>
                            <div>
                              Completed:{' '}
                              {step.completedAt ? formatFullDateTime(step.completedAt) : 'In progress'}
                            </div>
                          </div>

                          {step.inputSummary ? (
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold text-[#334155]">
                                Input Summary (Redacted)
                              </div>
                              <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-2 font-mono text-[11px] text-[#334155] break-all">
                                {step.inputSummary}
                              </div>
                            </div>
                          ) : null}

                          {step.agentMetadata ? (
                            <div className="space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <span className="font-semibold text-[#1E293B]">
                                  Nested {step.nodeType === 'agent_team' ? 'Team' : 'Agent'} Trace
                                </span>
                                <div className="flex flex-wrap gap-3 text-[#64748B]">
                                  <span>Status: {step.agentMetadata.status ?? '—'}</span>
                                  <span>Model: {step.agentMetadata.model ?? '—'}</span>
                                  <span>Steps: {step.agentMetadata.stepsExecuted ?? 0}</span>
                                  <span>Tool Calls: {step.agentMetadata.totalToolCalls ?? 0}</span>
                                </div>
                              </div>
                              <p className="text-[11px] text-[#64748B]">
                                Note: Persistent workflow step logs store flattened bounded trace
                                summaries.
                              </p>
                              <AgentTraceViewer trace={step.agentMetadata.trace} />
                            </div>
                          ) : null}

                          <JsonViewer data={step} title={`Step #${step.executionSequence} Raw JSON`} />
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        );

        const inputMetadataSection = (
          <Card>
            <CardContent className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setShowRawInput((prev) => !prev)}
                    aria-expanded={showRawInput}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer"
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

                  <button
                    type="button"
                    onClick={() => setShowRawRunJson((prev) => !prev)}
                    aria-expanded={showRawRunJson}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer"
                  >
                    {showRawRunJson ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {showRawRunJson ? 'Hide Raw Execution JSON' : 'Inspect Raw Execution JSON'}
                    </span>
                  </button>
                </div>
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
              {showRawRunJson ? (
                <JsonViewer
                  data={run}
                  title="Raw Persistent Run JSON"
                />
              ) : null}
            </CardContent>
          </Card>
        );

        return (
          <>
            {/* Run Error Banner (always prioritized first on failure/timeout/cancel) */}
            {run.error ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4 text-xs text-[#9F1239]"
              >
                <AlertTriangle className="h-4 w-4 text-[#E11D48] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-[#BE123C]">{run.error.code}</span>
                    {run.executedNodes > 0 && !run.finalOutput ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#FFFFFF] border border-[#FECDD3] px-2 py-0.5 text-[10px] font-medium text-[#9F1239]">
                        <span>Partial Output &amp; Step Traces Preserved ({run.executedNodes} executed)</span>
                        <InfoHelp topicId="partialOutput" />
                      </span>
                    ) : null}
                  </div>
                  <p>{run.error.message}</p>
                </div>
              </div>
            ) : null}

            {/* Unified Telemetry & Timestamps Bento Summary */}
            <Card>
              <CardContent className="p-4 space-y-3 text-xs">
                <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5">
                    <div className="flex items-center gap-1 text-[#64748B]">
                      <span>Current Step</span>
                      <InfoHelp topicId="currentStep" />
                    </div>
                    <div className="mt-1 font-mono font-semibold text-[#1E293B] truncate">
                      {run.currentNodeId ?? (isTerminal ? 'Finished' : 'Queued')}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5">
                    <div className="flex items-center gap-1 text-[#64748B]">
                      <span>Executed Steps</span>
                      <InfoHelp topicId="executedSteps" />
                    </div>
                    <div className="mt-1 font-mono font-semibold text-[#1E293B]">{run.executedNodes}</div>
                  </div>
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5">
                    <div className="flex items-center gap-1 text-[#64748B]">
                      <span>Queue Wait Time</span>
                      <InfoHelp topicId="queueWaitTime" />
                    </div>
                    <div className="mt-1 font-mono font-semibold text-[#1E293B]">
                      {run.queueWaitMs !== null && run.queueWaitMs !== undefined
                        ? formatDuration(run.queueWaitMs)
                        : '—'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5">
                    <div className="flex items-center gap-1 text-[#64748B]">
                      <span>Execution Duration</span>
                      <InfoHelp topicId="executionDuration" />
                    </div>
                    <div className="mt-1 font-mono font-semibold text-[#1E293B]">
                      {run.durationMs !== null && run.durationMs !== undefined
                        ? formatDuration(run.durationMs)
                        : '—'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5">
                    <div className="flex items-center gap-1 text-[#64748B]">
                      <span>Knowledge Base</span>
                      <InfoHelp topicId="knowledgeBase" />
                    </div>
                    <div className="mt-1 flex items-center gap-1 text-[#1E293B] truncate">
                      {run.knowledgeBaseId ? <Database className="h-3 w-3 shrink-0 text-[#635BDB]" /> : null}
                      <span className="truncate">{kbName ?? 'None'}</span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5">
                    <div className="flex items-center gap-1 text-[#64748B]">
                      <span>Cited References</span>
                      <InfoHelp topicId="citedSources" />
                    </div>
                    <div className="mt-1 font-mono font-semibold text-[#1E293B]">
                      {run.sourceReferences.length}
                    </div>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-3 border-t border-[#E2E8F0] pt-2.5 text-[11px]">
                  <div>
                    <span className="text-[#64748B]">Created: </span>
                    <span className="text-[#1E293B] font-medium">{formatFullDateTime(run.createdAt)}</span>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Started: </span>
                    <span className="text-[#1E293B] font-medium">
                      {run.startedAt ? formatFullDateTime(run.startedAt) : 'Not yet started'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Completed: </span>
                    <span className="text-[#1E293B] font-medium">
                      {run.completedAt ? formatFullDateTime(run.completedAt) : 'In progress'}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>

            {isActive ? (
              <>
                {graphSection}
                {timelineSection}
                {finalOutputSection}
                {sourcesSection}
                {inputMetadataSection}
              </>
            ) : (
              <>
                {finalOutputSection}
                {sourcesSection}
                {nextActionsSection}
                {timelineSection}
                {graphSection}
                {inputMetadataSection}
              </>
            )}
          </>
        );
      })() : null}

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
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1">
          <div className="font-semibold text-[#1E293B]">{run?.workflowName}</div>
          <div className="font-mono text-[11px] text-[#64748B]">{runId}</div>
        </div>
      </Modal>
    </div>
  );
}

export default WorkflowRunDetailPage;
