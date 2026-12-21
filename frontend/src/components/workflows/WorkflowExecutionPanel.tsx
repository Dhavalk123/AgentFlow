import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Clock,
  GitBranch,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { isApiError } from '../../api';
import { isUncertainExecutionError } from '../../lib/agentUtils';
import { formatDuration } from '../../lib/executionUtils';
import { SAME_TASK_THREE_APPROACHES } from '../../lib/threeApproachesDemo';
import { FLAGSHIP_DEMO_WORKFLOWS } from '../../lib/workflowDemos';
import {
  extractRequiredInputFields,
  MAX_EXECUTED_NODES,
  MAX_WORKFLOW_DURATION_SECONDS,
  MAX_WORKFLOW_INPUT_CHARS,
  validateWorkflowInputsClient,
  WORKFLOW_NODE_TYPE_META,
} from '../../lib/workflowUtils';
import type {
  KnowledgeBaseResponse,
  TemplateSampleInputSchema,
  WorkflowDefinitionSchema,
  WorkflowRunResponse,
} from '../../types/api';
import { AgentSourcesPanel } from '../agents/AgentSourcesPanel';
import { AgentTraceViewer } from '../agents/AgentTraceViewer';
import { SafeFormattedText } from '../agents/SafeFormattedText';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  InfoHelp,
  Input,
  JsonViewer,
  LoadingSpinner,
  Modal,
  StatusIndicator,
  Textarea,
} from '../ui';

export interface WorkflowExecutionModalProps {
  open: boolean;
  definition: WorkflowDefinitionSchema;
  knowledgeBaseMap: Map<string, KnowledgeBaseResponse>;
  sampleInputs?: TemplateSampleInputSchema[];
  isSubmittingSync: boolean;
  isSubmittingAsync: boolean;
  syncError: Error | null;
  asyncError: Error | null;
  onClose: () => void;
  onRunSync: (inputs: Record<string, unknown>) => void;
  onRunBackground: (inputs: Record<string, unknown>) => void;
}

export function WorkflowExecutionModal({
  open,
  definition,
  knowledgeBaseMap,
  sampleInputs,
  isSubmittingSync,
  isSubmittingAsync,
  syncError,
  asyncError,
  onClose,
  onRunSync,
  onRunBackground,
}: WorkflowExecutionModalProps) {
  const requiredFields = useMemo(
    () => extractRequiredInputFields(definition),
    [definition],
  );
  const availableSamples = useMemo<TemplateSampleInputSchema[]>(() => {
    if (sampleInputs && sampleInputs.length > 0) {
      return sampleInputs;
    }
    const matchingDemo = FLAGSHIP_DEMO_WORKFLOWS.find(
      (d) => d.definition.name === definition.name,
    );
    if (matchingDemo?.sampleInputs?.length) {
      return matchingDemo.sampleInputs;
    }
    if (SAME_TASK_THREE_APPROACHES.workflow.definition.name === definition.name) {
      return [
        {
          id: 'incident-sample',
          label: 'Load Incident #INC-402 Sample',
          description: SAME_TASK_THREE_APPROACHES.workflow.summary,
          inputs: SAME_TASK_THREE_APPROACHES.workflow.sampleInputs,
        },
      ];
    }
    return [];
  }, [definition.name, sampleInputs]);

  const [mode, setMode] = useState<'background' | 'sync'>('background');
  const [jsonInputMode, setJsonInputMode] = useState(false);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [rawJson, setRawJson] = useState('{\n  "text": ""\n}');
  const [clientErrors, setClientErrors] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setClientErrors([]);
    const initialFields: Record<string, string> = {};
    requiredFields.forEach((f) => {
      initialFields[f] = fieldValues[f] ?? '';
    });
    setFieldValues(initialFields);
    if (!jsonInputMode) {
      setRawJson(JSON.stringify(initialFields, null, 2));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, definition.name]);

  const busy = isSubmittingSync || isSubmittingAsync;
  const activeError = asyncError ?? syncError;
  const kbName = definition.knowledgeBaseId
    ? knowledgeBaseMap.get(definition.knowledgeBaseId)?.name ?? definition.knowledgeBaseId
    : null;

  const buildValidatedInputs = (): Record<string, unknown> | null => {
    let candidateInputs: Record<string, unknown> = {};
    if (jsonInputMode) {
      try {
        const parsed = JSON.parse(rawJson);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          setClientErrors(['Workflow JSON inputs must be a key-value JSON object.']);
          return null;
        }
        candidateInputs = parsed as Record<string, unknown>;
      } catch {
        setClientErrors(['Invalid JSON syntax in workflow inputs.']);
        return null;
      }
    } else {
      for (const [k, v] of Object.entries(fieldValues)) {
        if (v !== '') {
          candidateInputs[k] = v;
        }
      }
    }

    const check = validateWorkflowInputsClient(definition, candidateInputs);
    if (!check.valid) {
      setClientErrors(check.errors);
      return null;
    }
    setClientErrors([]);
    return candidateInputs;
  };

  const applySampleInputs = (sample: Record<string, unknown>) => {
    const strMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(sample)) {
      strMap[k] = typeof v === 'string' ? v : JSON.stringify(v);
    }
    setFieldValues(strMap);
    setRawJson(JSON.stringify(sample, null, 2));
    setClientErrors([]);
  };

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title="Run Workflow"
      description="Review workflow summary, enter input values, and choose background or synchronous execution."
      footer={
        <>
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={busy}
            leftIcon={<Play className="h-3.5 w-3.5" />}
            onClick={() => {
              const inputs = buildValidatedInputs();
              if (!inputs) return;
              if (mode === 'background') {
                onRunBackground(inputs);
              } else {
                onRunSync(inputs);
              }
            }}
          >
            {mode === 'background' ? 'Run in Background' : 'Run and Wait for Result'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Submitted Definition Summary */}
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#1E293B]">{definition.name || 'Untitled'}</span>
            <span className="font-mono text-[11px] text-[#64748B]">
              {definition.nodes.length} steps · {definition.edges.length} links
            </span>
          </div>
          <div className="text-[11px] text-[#64748B]">
            Knowledge Base:{' '}
            <span className="text-[#334155] font-medium">{kbName ?? 'None (general tools only)'}</span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
            <span>
              Fixed server safety bounds: max {MAX_WORKFLOW_DURATION_SECONDS}s runtime · max{' '}
              {MAX_EXECUTED_NODES} executed steps · max{' '}
              {MAX_WORKFLOW_INPUT_CHARS.toLocaleString()} input chars
            </span>
            <InfoHelp topicId="workflowLimits" />
          </div>
        </div>

        {/* Execution Mode Selection */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-semibold text-[#1E293B]">Execution Mode</label>
            <InfoHelp topicId="backgroundExecution" />
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
            <button
              type="button"
              disabled={busy}
              onClick={() => setMode('background')}
              className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                mode === 'background'
                  ? 'border-[#635BDB] bg-[#EEF2FF] text-[#1E293B] shadow-xs'
                  : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#475569] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-semibold text-[#1E293B]">
                <span>Run in background</span>
                <span className="rounded bg-[#ECFDF5] border border-[#A7F3D0] px-1.5 py-0.5 text-[10px] font-medium text-[#047857]">
                  Recommended
                </span>
              </div>
              <p className="mt-1 text-[11px] text-[#64748B]">
                Saves a persistent run ID immediately (HTTP 202) so you can leave and monitor
                step progress live.
              </p>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setMode('sync')}
              className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                mode === 'sync'
                  ? 'border-[#635BDB] bg-[#EEF2FF] text-[#1E293B] shadow-xs'
                  : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#475569] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'
              }`}
            >
              <div className="font-semibold text-[#1E293B]">Run and wait for result</div>
              <p className="mt-1 text-[11px] text-[#64748B]">
                Keeps the browser request open until completion (up to{' '}
                {MAX_WORKFLOW_DURATION_SECONDS}s) and shows inline traces.
              </p>
            </button>
          </div>
        </div>

        {/* Workflow Inputs */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#1E293B]">Workflow Inputs</span>
            <button
              type="button"
              onClick={() => {
                if (!jsonInputMode) {
                  setRawJson(JSON.stringify(fieldValues, null, 2));
                } else {
                  try {
                    const parsed = JSON.parse(rawJson);
                    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
                      const nextMap: Record<string, string> = {};
                      for (const [k, v] of Object.entries(parsed)) {
                        nextMap[k] = typeof v === 'string' ? v : JSON.stringify(v);
                      }
                      setFieldValues(nextMap);
                    }
                  } catch {
                    // keep current
                  }
                }
                setJsonInputMode((prev) => !prev);
              }}
              className="text-[11px] font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer"
            >
              {jsonInputMode ? 'Switch to Form Fields' : 'Switch to Advanced JSON'}
            </button>
          </div>

          {availableSamples.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 text-[#64748B]">
                <Sparkles className="h-3 w-3 text-[#D97706]" aria-hidden="true" />
                <span>Sample Inputs:</span>
              </span>
              {availableSamples.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  disabled={busy}
                  onClick={() => applySampleInputs(sample.inputs)}
                  className="rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-[#334155] hover:border-[#635BDB] hover:bg-[#EEF2FF] hover:text-[#4338CA] cursor-pointer"
                  title={sample.description ?? undefined}
                >
                  {sample.label}
                </button>
              ))}
            </div>
          ) : null}

          {jsonInputMode ? (
            <Textarea
              label="JSON Inputs Object"
              monospace
              rows={6}
              value={rawJson}
              disabled={busy}
              onChange={(e) => setRawJson(e.target.value)}
            />
          ) : requiredFields.length > 0 ? (
            <div className="space-y-3">
              {requiredFields.map((field) => (
                <Textarea
                  key={field}
                  label={`${field} *`}
                  rows={field === 'text' || field === 'request' || field === 'report' ? 3 : 2}
                  disabled={busy}
                  value={fieldValues[field] ?? ''}
                  placeholder={`Enter required input "${field}"…`}
                  onChange={(e) =>
                    setFieldValues((prev) => ({ ...prev, [field]: e.target.value }))
                  }
                />
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] text-[#64748B]">
                No required fields are declared on the Start Input step. You can still pass optional
                key-value data or run directly.
              </p>
              <Input
                label="Optional text input (input.text)"
                disabled={busy}
                value={fieldValues.text ?? ''}
                onChange={(e) =>
                  setFieldValues((prev) => ({ ...prev, text: e.target.value }))
                }
              />
            </div>
          )}

          {clientErrors.length > 0 ? (
            <div
              role="alert"
              className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] p-2.5 text-xs text-[#9F1239] space-y-1"
            >
              {clientErrors.map((err) => (
                <div key={err}>{err}</div>
              ))}
            </div>
          ) : null}

          {activeError ? (
            isUncertainExecutionError(activeError) ? (
              <div
                role="alert"
                className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E]"
              >
                Connection was interrupted before the server confirmed submission. Do not blindly
                resubmit — inspect{' '}
                <Link to="/executions" className="underline font-medium">
                  Activity History
                </Link>{' '}
                or Workflow Runs first.
              </div>
            ) : (
              <FriendlyErrorCard error={activeError} resourceLabel="Workflow submission" />
            )
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

export interface WorkflowSyncResultPanelProps {
  submittedDefinition: WorkflowDefinitionSchema;
  submittedInputs: Record<string, unknown>;
  isPending: boolean;
  error: Error | null;
  stoppedByClient: boolean;
  result: WorkflowRunResponse | null;
  knowledgeBaseMap: Map<string, KnowledgeBaseResponse>;
  onStopWaiting: () => void;
}

export function WorkflowSyncResultPanel({
  submittedDefinition,
  submittedInputs,
  isPending,
  error,
  stoppedByClient,
  result,
  knowledgeBaseMap,
  onStopWaiting,
}: WorkflowSyncResultPanelProps) {
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [showRawJson, setShowRawJson] = useState(false);
  const [highlightedRef, setHighlightedRef] = useState<string | null>(null);
  const sourceRefsMap = useRef<Map<string, HTMLDivElement>>(new Map());

  if (!isPending && !error && !stoppedByClient && !result) {
    return null;
  }

  const validSourceSet = new Set(
    (result?.sources ?? [])
      .map((s) => s.reference)
      .filter((r): r is string => Boolean(r)),
  );

  const handleCitationClick = (ref: string) => {
    setHighlightedRef(ref);
    const el = sourceRefsMap.current.get(ref);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      el.focus({ preventScroll: true });
    }
  };

  const kbName = submittedDefinition.knowledgeBaseId
    ? knowledgeBaseMap.get(submittedDefinition.knowledgeBaseId)?.name ??
      submittedDefinition.knowledgeBaseId
    : null;

  return (
    <Card variant="elevated">
      <CardHeader>
        <div>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <span>Synchronous Workflow Execution</span>
            {result ? (
              <StatusIndicator
                status={result.status}
                label={
                  result.status === 'completed'
                    ? 'Completed'
                    : result.status === 'timed_out'
                      ? 'Timed Out'
                      : 'Failed'
                }
              />
            ) : null}
          </CardTitle>
          <CardDescription>
            Submitted snapshot: {submittedDefinition.name} ({submittedDefinition.nodes.length}{' '}
            steps · KB: {kbName ?? 'None'}) · Inputs:{' '}
            {Object.keys(submittedInputs).join(', ') || 'none'}
          </CardDescription>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {isPending ? (
          <div
            role="status"
            className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 text-xs"
          >
            <div className="flex items-start gap-3">
              <LoadingSpinner size="sm" label="Running workflow" className="mt-0.5 shrink-0" />
              <div className="space-y-1">
                <div className="font-semibold text-[#1E3A8A]">
                  Executing workflow synchronously…
                </div>
                <p className="text-[#1D4ED8]/85">
                  The request remains open until completion (max{' '}
                  {MAX_WORKFLOW_DURATION_SECONDS}s).
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={onStopWaiting}
                leftIcon={<Square className="h-3 w-3" />}
              >
                Stop Waiting
              </Button>
              <InfoHelp topicId="stopClientWait" />
            </div>
          </div>
        ) : null}

        {stoppedByClient ? (
          <div
            role="status"
            className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]"
          >
            Stopped waiting in the browser. Aborting the browser HTTP request does not cancel
            already-running work on the backend — check{' '}
            <Link to="/executions" className="underline font-medium text-[#B45309]">
              Activity History
            </Link>{' '}
            for the server result.
          </div>
        ) : null}

        {error && !(isApiError(error) && error.isAborted) ? (
          isUncertainExecutionError(error) ? (
            <div
              role="alert"
              className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-xs text-[#92400E]"
            >
              Network interruption while waiting for synchronous workflow response. Check{' '}
              <Link to="/executions" className="underline font-medium text-[#B45309]">
                Activity History
              </Link>{' '}
              before re-running.
            </div>
          ) : (
            <FriendlyErrorCard error={error} resourceLabel="Workflow execution" />
          )
        ) : null}

        {result ? (
          <div className="space-y-5">
            {result.error ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3.5 text-xs text-[#9F1239]"
              >
                <AlertTriangle className="h-4 w-4 text-[#E11D48] shrink-0 mt-0.5" />
                <div>
                  <span className="font-mono font-semibold text-[#BE123C] mr-2">
                    {result.error.code}
                  </span>
                  <span>{result.error.message}</span>
                </div>
              </div>
            ) : null}

            {/* Summary Metrics */}
            <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-4 text-xs">
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                <div className="flex items-center gap-1 text-[#64748B]">
                  <span>Steps Executed</span>
                  <InfoHelp topicId="executedSteps" />
                </div>
                <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                  {result.executedNodes}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                <div className="flex items-center gap-1 text-[#64748B]">
                  <span>Time Taken</span>
                  <InfoHelp topicId="executionDuration" />
                </div>
                <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                  {formatDuration(result.durationMs)}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                <div className="flex items-center gap-1 text-[#64748B]">
                  <span>Cited References</span>
                  <InfoHelp topicId="citedSources" />
                </div>
                <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                  {result.sourceReferences.length}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                <div className="text-[#64748B]">Activity Record</div>
                <div className="mt-0.5">
                  <Link
                    to="/executions"
                    className="inline-flex items-center gap-1 text-[#5145CD] hover:text-[#4338CA] font-medium"
                  >
                    <span>Activity History</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            </div>

            {/* Final Output / Error Priority */}
            {result.status !== 'completed' ? (
              <>
                {result.finalOutput ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                        Partial / Final Output
                      </h4>
                      <CopyButton
                        value={JSON.stringify(result.finalOutput, null, 2)}
                        label="Copy Output"
                      />
                    </div>
                    <JsonViewer data={result.finalOutput} title="Structured Output Payload" />
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-[#FECDD3] bg-[#FFF1F2]/60 p-3 text-xs text-[#9F1239]">
                    No final output reached before execution stopped ({result.executedNodes} step{result.executedNodes === 1 ? '' : 's'} recorded below). Completed step traces are preserved.
                  </div>
                )}
              </>
            ) : result.finalOutput ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                    Final Workflow Output
                  </h4>
                  <CopyButton
                    value={JSON.stringify(result.finalOutput, null, 2)}
                    label="Copy Output"
                  />
                </div>

                {/* Highlight rich text output fields safely */}
                <div className="space-y-2.5">
                  {Object.entries(result.finalOutput).map(([k, v]) => {
                    if (k === 'sources' || k === 'sourceReferences') return null;
                    if (typeof v === 'string' && v.trim()) {
                      return (
                        <div
                          key={k}
                          className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-1.5"
                        >
                          <div className="font-mono text-[11px] font-semibold text-[#047857]">
                            {k}
                          </div>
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
                </div>

                <JsonViewer data={result.finalOutput} title="Structured Output Payload" />
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-3 text-xs text-[#64748B]">
                No final output reached (workflow stopped before reaching an output step).
                Completed step traces below are preserved.
              </div>
            )}

            {/* Shared Citations */}
            <AgentSourcesPanel
              sources={result.sources}
              sourceReferences={result.sourceReferences}
              highlightedReference={highlightedRef}
              setCardRef={(ref, el) => {
                if (el) sourceRefsMap.current.set(ref, el);
                else sourceRefsMap.current.delete(ref);
              }}
            />

            {/* Per-Node Execution Trace */}
            <div className="space-y-2.5">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                <span>Step-by-Step Execution Details ({result.trace.length})</span>
                <InfoHelp topicId="executionTrace" />
              </h4>

              <div className="space-y-2">
                {result.trace.map((step, idx) => {
                  const key = `${step.nodeId}-${idx}`;
                  const open = Boolean(expandedSteps[key]);
                  const typeMeta = WORKFLOW_NODE_TYPE_META[step.nodeType];

                  return (
                    <div
                      key={key}
                      className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-3 space-y-2 text-xs shadow-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="font-mono text-[11px] text-[#64748B]">
                            #{idx + 1}
                          </span>
                          <span className="font-mono font-semibold text-[#1E293B]">
                            {step.nodeId}
                          </span>
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] ${typeMeta.badgeClass}`}>
                            {typeMeta.shortLabel}
                          </span>
                          <StatusIndicator status={step.status} />
                          {step.selectedBranch ? (
                            <span className="inline-flex items-center gap-1 rounded border border-[#DDD6FE] bg-[#EDE9FE] px-1.5 py-0.5 font-mono text-[10px] text-[#5B21B6]">
                              <GitBranch className="h-3 w-3" />
                              branch: {step.selectedBranch}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#64748B]">
                            <Clock className="h-3 w-3" />
                            {formatDuration(step.durationMs)}
                          </span>
                          {step.attemptCount > 1 ? (
                            <span className="text-[11px] font-medium text-[#B45309]">
                              {step.attemptCount} attempts
                            </span>
                          ) : null}
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedSteps((prev) => ({ ...prev, [key]: !prev[key] }))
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
                        <p className="text-[11px] text-[#334155] break-words">
                          {step.outputSummary}
                        </p>
                      ) : null}

                      {step.error ? (
                        <div className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-2.5 py-1.5 text-[11px] text-[#9F1239]">
                          <span className="font-mono font-semibold text-[#BE123C] mr-1.5">
                            {step.error.code}:
                          </span>
                          {step.error.message}
                        </div>
                      ) : null}

                      {open ? (
                        <div className="space-y-3 border-t border-[#E2E8F0] pt-2.5">
                          {step.inputSummary ? (
                            <div className="text-[11px] text-[#64748B]">
                              <span className="font-semibold text-[#334155]">Input Summary: </span>
                              <span className="font-mono break-all text-[#334155]">{step.inputSummary}</span>
                            </div>
                          ) : null}

                          {step.agentMetadata ? (
                            <div className="space-y-2">
                              <div className="flex flex-wrap gap-3 text-[11px] text-[#64748B]">
                                <span>Model: {step.agentMetadata.model ?? '—'}</span>
                                <span>Steps: {step.agentMetadata.stepsExecuted ?? 0}</span>
                                <span>Tool Calls: {step.agentMetadata.totalToolCalls ?? 0}</span>
                              </div>
                              <AgentTraceViewer trace={step.agentMetadata.trace} />
                            </div>
                          ) : null}

                          <JsonViewer data={step} title={`Step ${step.nodeId} Raw Trace`} />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowRawJson((prev) => !prev)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer"
              >
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{showRawJson ? 'Hide Full Response JSON' : 'Inspect Full Response JSON'}</span>
              </button>
              {showRawJson ? (
                <div className="mt-2">
                  <JsonViewer data={result} title="Synchronous WorkflowRunResponse" />
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
