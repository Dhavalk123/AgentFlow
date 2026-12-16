import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  ChevronDown,
  ChevronRight,
  Database,
  Info,
  Play,
  Settings2,
  ShieldCheck,
  Square,
  Wrench,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { isApiError } from '../../api';
import { useRunSingleAgent, useTools } from '../../hooks/useAgents';
import { useKnowledgeBases } from '../../hooks/useKnowledgeBases';
import {
  DEFAULT_MAX_AGENT_STEPS,
  getAgentStatusMeta,
  getToolPresentation,
  isUncertainExecutionError,
  MAX_AGENT_STEPS_LIMIT,
  MAX_AGENT_TASK_LENGTH,
  MAX_SINGLE_AGENT_DURATION_SECONDS,
  MAX_SINGLE_AGENT_TOOL_CALLS,
  MAX_TOOL_RESULT_CHARS,
  parsePartialAgentExecution,
  type PartialAgentExecutionPayload,
  validateSingleAgentInput,
} from '../../lib/agentUtils';
import { formatDuration } from '../../lib/executionUtils';
import type { AgentRunResponse } from '../../types/api';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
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
  Input,
  JsonViewer,
  LoadingSpinner,
  Select,
  StatusIndicator,
  Textarea,
} from '../ui';
import { AgentSourcesPanel } from './AgentSourcesPanel';
import { AgentTraceViewer } from './AgentTraceViewer';
import { SafeFormattedText } from './SafeFormattedText';

interface SingleAgentSnapshot {
  task: string;
  maxSteps: number;
  kbName: string | null;
  response: AgentRunResponse;
}

const EXAMPLE_TASKS = [
  'Summarize the following business report in three bullet points: NovaTech earned ₹10 lakh revenue, spent ₹7 lakh, reached 92% customer satisfaction, and noted rising delivery delays.',
  'Read the connected knowledge base documents and summarize the main policy rules clearly with citations.',
];

export function SingleAgentTab() {
  const toolsQuery = useTools();
  const kbQuery = useKnowledgeBases();
  const runMutation = useRunSingleAgent();

  const abortRef = useRef<AbortController | null>(null);
  const runSequenceRef = useRef(0);
  const sourceCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const [task, setTask] = useState('');
  const [selectedKbId, setSelectedKbId] = useState('');
  const [maxStepsInput, setMaxStepsInput] = useState(String(DEFAULT_MAX_AGENT_STEPS));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [validationErrors, setValidationErrors] = useState<{
    task?: string;
    maxSteps?: string;
    knowledgeBaseId?: string;
  }>({});

  const [latestSnapshot, setLatestSnapshot] = useState<SingleAgentSnapshot | null>(null);
  const [highlightedRef, setHighlightedRef] = useState<string | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const [stoppedByClientNotice, setStoppedByClientNotice] = useState(false);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const selectedKb = useMemo(
    () =>
      selectedKbId ? kbQuery.knowledgeBaseMap.get(selectedKbId) ?? null : null,
    [selectedKbId, kbQuery.knowledgeBaseMap],
  );

  const kbSelectOptions = useMemo(
    () =>
      kbQuery.knowledgeBases.map((kb) => ({
        value: kb.id,
        label: `${kb.name} (${kb.documentCount} docs, ${kb.chunkCount} segments)`,
      })),
    [kbQuery.knowledgeBases],
  );

  const registeredTools = toolsQuery.data?.tools ?? [];

  const handleStopWaiting = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setStoppedByClientNotice(true);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (runMutation.isPending) {
      return;
    }

    const check = validateSingleAgentInput({
      task,
      maxStepsInput,
      knowledgeBaseId: selectedKbId,
    });
    setValidationErrors(check.errors);
    if (!check.valid) {
      if (check.errors.maxSteps) {
        setShowAdvanced(true);
      }
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSequenceRef.current;

    setStoppedByClientNotice(false);
    setHighlightedRef(null);
    setShowRawJson(false);

    try {
      const response = await runMutation.mutateAsync({
        payload: {
          task: check.trimmedTask,
          maxSteps: check.maxSteps,
          ...(check.knowledgeBaseId ? { knowledgeBaseId: check.knowledgeBaseId } : {}),
        },
        signal: controller.signal,
      });

      if (!controller.signal.aborted && runSequenceRef.current === seq) {
        setLatestSnapshot({
          task: check.trimmedTask,
          maxSteps: check.maxSteps,
          kbName: selectedKb?.name ?? null,
          response,
        });
      }
    } catch (err) {
      if (isApiError(err) && err.isAborted) {
        return;
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };

  const partialFailure: PartialAgentExecutionPayload | null = useMemo(() => {
    if (!runMutation.isError || !isApiError(runMutation.error)) {
      return null;
    }
    return parsePartialAgentExecution(runMutation.error.partialExecution);
  }, [runMutation.isError, runMutation.error]);

  const validSourceRefSet = useMemo(
    () =>
      new Set(
        (latestSnapshot?.response.sources ?? [])
          .map((s) => s.reference)
          .filter((r): r is string => Boolean(r)),
      ),
    [latestSnapshot],
  );

  const handleCitationClick = (ref: string) => {
    setHighlightedRef(ref);
    const targetEl = sourceCardRefs.current.get(ref);
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      targetEl.focus({ preventScroll: true });
    }
  };

  return (
    <div className="space-y-6">
      {/* Configuration Card */}
      <Card variant="elevated">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-[#818cf8]" aria-hidden="true" />
              <span>Single AI Agent Configuration</span>
              <InfoHelp topicId="aiAgent" />
              <InfoHelp
                topicId="chatbotVsAgent"
                ariaLabel="Learn the difference between a chatbot and an AI agent"
              />
            </CardTitle>
            <CardDescription>
              Give one autonomous agent a task and an optional document knowledge base. The
              agent chooses which active tools to call step by step up to your configured limit.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          <form noValidate onSubmit={handleSubmit} className="space-y-5">
            {/* Task Input */}
            <div className="space-y-2">
              <Textarea
                label="Task Instruction"
                helpTopicId="agentTask"
                placeholder="Example: Read the available company policy documents and summarize the employee leave rules."
                rows={4}
                value={task}
                disabled={runMutation.isPending}
                error={validationErrors.task}
                hint={`${task.trim().length.toLocaleString()} / ${MAX_AGENT_TASK_LENGTH.toLocaleString()} characters`}
                onChange={(e) => {
                  setTask(e.target.value);
                  if (validationErrors.task) {
                    setValidationErrors((prev) => ({ ...prev, task: undefined }));
                  }
                }}
              />

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-[#64748b]">Try an example prompt:</span>
                {EXAMPLE_TASKS.map((ex, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={runMutation.isPending}
                    onClick={() => {
                      setTask(ex);
                      setValidationErrors((prev) => ({ ...prev, task: undefined }));
                    }}
                    className="rounded border border-[rgba(148,163,184,0.2)] bg-[#0f172a] px-2 py-1 text-[#cbd5e1] hover:border-[rgba(129,140,248,0.45)] hover:text-[#f8fafc] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {idx === 0 ? 'Fill Business Report Example' : 'Fill Policy Research Example'}
                  </button>
                ))}
              </div>
            </div>

            {/* Knowledge Base Access Scope */}
            <div className="space-y-2">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1 min-w-0">
                  <Select
                    label="Documents Agent Can Access (Knowledge Base Scope)"
                    helpTopicId="knowledgeBase"
                    placeholder="None — general tools only (no document access)"
                    value={selectedKbId}
                    options={kbSelectOptions}
                    disabled={runMutation.isPending || kbQuery.isError}
                    error={validationErrors.knowledgeBaseId}
                    hint="Optional single knowledge base scope. Leave blank to disable document search tools."
                    onChange={(e) => {
                      setSelectedKbId(e.target.value);
                      if (validationErrors.knowledgeBaseId) {
                        setValidationErrors((prev) => ({
                          ...prev,
                          knowledgeBaseId: undefined,
                        }));
                      }
                    }}
                  />
                </div>
                <Link
                  to="/knowledge-bases"
                  className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                >
                  <span>Manage KBs</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              {kbQuery.isError ? (
                <FriendlyErrorCard
                  error={kbQuery.error}
                  resourceLabel="Knowledge base list"
                  onRetry={() => {
                    void kbQuery.refetch();
                  }}
                />
              ) : null}

              {selectedKb ? (
                <div className="rounded-md border border-[rgba(129,140,248,0.26)] bg-[rgba(129,140,248,0.08)] px-3.5 py-2.5 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#f8fafc] flex items-center gap-1.5">
                      <Database className="h-3.5 w-3.5 text-[#818cf8]" aria-hidden="true" />
                      {selectedKb.name}
                    </span>
                    <span className="font-mono text-[11px] text-[#c7d2fe]">
                      {selectedKb.documentCount} docs · {selectedKb.chunkCount} segments
                    </span>
                  </div>
                  {selectedKb.description ? (
                    <p className="text-[11px] text-[#cbd5e1]">{selectedKb.description}</p>
                  ) : null}
                  {selectedKb.documentCount === 0 ? (
                    <p className="text-[11px] text-[#fcd34d]">
                      Warning: This knowledge base currently has 0 documents. Upload files first
                      if your task depends on document facts.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* Dynamic Active Tools Preview (honest backend tool scoping) */}
            <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#e2e8f0]">
                  <Wrench className="h-3.5 w-3.5 text-[#818cf8]" aria-hidden="true" />
                  <span>Tools Active for This Single-Agent Run</span>
                  <InfoHelp topicId="toolRegistry" />
                </div>
                <span className="text-[11px] text-[#94a3b8]">
                  {selectedKbId
                    ? 'General + Document tools enabled'
                    : 'General tools only (KB tools hidden)'}
                </span>
              </div>

              {toolsQuery.isError ? (
                <FriendlyErrorCard
                  error={toolsQuery.error}
                  resourceLabel="Tool registry"
                  onRetry={() => {
                    void toolsQuery.refetch();
                  }}
                />
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {registeredTools.map((tool) => {
                    const meta = getToolPresentation(tool.name);
                    const isActive = !tool.requiresKnowledgeBase || Boolean(selectedKbId);
                    return (
                      <div
                        key={tool.name}
                        className={`rounded-md border px-3 py-2 text-xs flex items-start justify-between gap-2 ${
                          isActive
                            ? 'border-[rgba(16,185,129,0.28)] bg-[#131c31]'
                            : 'border-[rgba(148,163,184,0.12)] bg-[#0b1120]/60 opacity-65'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[#f1f5f9]">
                            {meta.friendlyName}
                          </div>
                          <div className="text-[11px] text-[#94a3b8] line-clamp-1">
                            {tool.description}
                          </div>
                        </div>
                        <StatusIndicator
                          status={isActive ? 'completed' : 'neutral'}
                          label={isActive ? 'Active' : 'Needs KB'}
                          showDot={false}
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="text-[11px] text-[#64748b] flex items-start gap-1.5">
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  The single-agent endpoint automatically enables general tools and activates
                  document tools when a knowledge base is chosen. To restrict exact per-agent
                  allowed tools, use the Multi-Agent Teams tab.
                </span>
              </p>
            </div>

            {/* Advanced Execution Settings */}
            <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a]">
              <button
                type="button"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((prev) => !prev)}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left text-xs font-medium text-[#cbd5e1] hover:text-[#f8fafc] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Settings2 className="h-3.5 w-3.5 text-[#818cf8]" aria-hidden="true" />
                  <span>Execution Limits &amp; Safety Bounds</span>
                  <span className="font-mono text-[11px] text-[#64748b]">
                    (maxSteps: {maxStepsInput || DEFAULT_MAX_AGENT_STEPS} · max{' '}
                    {MAX_SINGLE_AGENT_DURATION_SECONDS}s)
                  </span>
                </span>
                {showAdvanced ? (
                  <ChevronDown className="h-4 w-4 text-[#94a3b8]" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[#94a3b8]" aria-hidden="true" />
                )}
              </button>

              {showAdvanced ? (
                <div className="border-t border-[rgba(148,163,184,0.12)] p-4 space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Input
                      type="number"
                      min={1}
                      max={MAX_AGENT_STEPS_LIMIT}
                      step={1}
                      label="Maximum Execution Steps (maxSteps)"
                      helpTopicId="agentMaxSteps"
                      value={maxStepsInput}
                      disabled={runMutation.isPending}
                      error={validationErrors.maxSteps}
                      hint={`Maximum reasoning turns allowed (1–${MAX_AGENT_STEPS_LIMIT}, default ${DEFAULT_MAX_AGENT_STEPS}).`}
                      onChange={(e) => {
                        setMaxStepsInput(e.target.value);
                        if (validationErrors.maxSteps) {
                          setValidationErrors((prev) => ({
                            ...prev,
                            maxSteps: undefined,
                          }));
                        }
                      }}
                    />

                    <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0b1120] p-3 text-xs space-y-1.5">
                      <div className="flex items-center gap-1.5 font-semibold text-[#cbd5e1]">
                        <ShieldCheck
                          className="h-3.5 w-3.5 text-[#10b981]"
                          aria-hidden="true"
                        />
                        <span>Fixed Backend Safety Limits (Read-Only)</span>
                      </div>
                      <ul className="space-y-1 text-[11px] text-[#94a3b8]">
                        <li>
                          Max tool calls per run:{' '}
                          <code className="font-mono text-[#e2e8f0]">
                            {MAX_SINGLE_AGENT_TOOL_CALLS}
                          </code>
                        </li>
                        <li>
                          Max execution time:{' '}
                          <code className="font-mono text-[#e2e8f0]">
                            {MAX_SINGLE_AGENT_DURATION_SECONDS} seconds
                          </code>
                        </li>
                        <li>
                          Tool output context cap:{' '}
                          <code className="font-mono text-[#e2e8f0]">
                            {MAX_TOOL_RESULT_CHARS.toLocaleString()} chars
                          </code>
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Loading Feedback */}
            {runMutation.isPending ? (
              <div
                role="status"
                className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-[rgba(56,189,248,0.3)] bg-[rgba(56,189,248,0.08)] p-4 text-xs"
              >
                <div className="flex items-start gap-3">
                  <LoadingSpinner size="sm" label="Running single agent" className="mt-0.5 shrink-0" />
                  <div className="space-y-1">
                    <div className="font-semibold text-[#e0f2fe]">
                      Agent is executing tools and reasoning…
                    </div>
                    <p className="text-[#bae6fd]/85">
                      Results return when the synchronous run finishes (server deadline:{' '}
                      {MAX_SINGLE_AGENT_DURATION_SECONDS}s max).
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={handleStopWaiting}
                    leftIcon={<Square className="h-3 w-3" />}
                  >
                    Stop Waiting
                  </Button>
                  <InfoHelp topicId="stopClientWait" />
                </div>
              </div>
            ) : null}

            {stoppedByClientNotice ? (
              <div
                role="status"
                className="rounded-lg border border-[rgba(245,158,11,0.32)] bg-[rgba(245,158,11,0.08)] px-4 py-3 text-xs text-[#fde68a]"
              >
                Stopped waiting for the response in your browser. Note: Stopping the frontend
                request does not cancel already-started work or Gemini API usage on the backend.
                Check{' '}
                <Link to="/executions" className="underline font-medium text-[#fef3c7]">
                  Activity History
                </Link>{' '}
                for the server outcome.
              </div>
            ) : null}

            {/* Request Error / Uncertain Outcome */}
            {runMutation.isError &&
            !(isApiError(runMutation.error) && runMutation.error.isAborted) ? (
              isUncertainExecutionError(runMutation.error) ? (
                <div
                  role="alert"
                  className="rounded-lg border border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.08)] p-4 space-y-2 text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="h-4 w-4 text-[#f59e0b] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <div className="font-semibold text-[#fef3c7]">
                        Connection interrupted — check Activity History before retrying
                      </div>
                      <p className="text-[#fde68a]/90 leading-relaxed">
                        The browser lost connection or timed out waiting for the agent. Do not
                        automatically resubmit before checking{' '}
                        <Link to="/executions" className="underline font-medium">
                          Activity History
                        </Link>
                        .
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <FriendlyErrorCard
                  error={runMutation.error}
                  resourceLabel="Single agent execution"
                />
              )
            ) : null}

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={runMutation.isPending}
                leftIcon={<Play className="h-4 w-4" />}
              >
                {runMutation.isPending ? 'Running Agent…' : 'Run Agent'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Partial Failure Preservation Panel */}
      {partialFailure ? (
        <Card className="border-[rgba(245,158,11,0.36)] bg-[rgba(245,158,11,0.06)]">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2 text-[#fde68a]">
                <AlertTriangle className="h-4 w-4 text-[#f59e0b]" aria-hidden="true" />
                <span>Progress Completed Before Stopping</span>
                <StatusIndicator status="warning" label="Partial Execution" showDot={false} />
              </CardTitle>
              <CardDescription className="text-[#fde68a]/80">
                Although execution failed on a later step, completed tool steps and retrieved
                sources were preserved.
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-4 text-xs">
              <div className="rounded-md border border-[rgba(148,163,184,0.16)] bg-[#0f172a] px-3 py-2">
                <div className="text-[#94a3b8]">Partial Status</div>
                <div className="mt-0.5 font-mono text-[#f8fafc]">{partialFailure.status}</div>
              </div>
              <div className="rounded-md border border-[rgba(148,163,184,0.16)] bg-[#0f172a] px-3 py-2">
                <div className="text-[#94a3b8]">Steps Executed</div>
                <div className="mt-0.5 font-mono text-[#f8fafc]">
                  {partialFailure.stepsExecuted}
                </div>
              </div>
              <div className="rounded-md border border-[rgba(148,163,184,0.16)] bg-[#0f172a] px-3 py-2">
                <div className="text-[#94a3b8]">Tool Calls</div>
                <div className="mt-0.5 font-mono text-[#f8fafc]">
                  {partialFailure.totalToolCalls}
                </div>
              </div>
              <div className="rounded-md border border-[rgba(148,163,184,0.16)] bg-[#0f172a] px-3 py-2">
                <div className="text-[#94a3b8]">Time Taken</div>
                <div className="mt-0.5 font-mono text-[#f8fafc]">
                  {formatDuration(partialFailure.durationMs)}
                </div>
              </div>
            </div>

            <AgentTraceViewer trace={partialFailure.trace} />
            <AgentSourcesPanel
              sources={partialFailure.sources}
              sourceReferences={partialFailure.sourceReferences}
            />
          </CardContent>
        </Card>
      ) : null}

      {/* Final Single Agent Result Panel */}
      {latestSnapshot ? (
        <div className="space-y-5">
          {(() => {
            const res = latestSnapshot.response;
            const statusMeta = getAgentStatusMeta(res.status);
            return (
              <>
                <Card variant="elevated">
                  <CardHeader>
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle>Agent Result</CardTitle>
                        <StatusIndicator status={statusMeta.tone} label={statusMeta.label} />
                      </div>
                      <CardDescription className="break-words">
                        {statusMeta.description} · Submitted task: &ldquo;{latestSnapshot.task}&rdquo;
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <CopyButton value={res.answer} label="Copy Answer" />
                      <Link
                        to="/executions"
                        className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                      >
                        <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Activity History</span>
                      </Link>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-4">
                    <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0b1120] p-4">
                      <SafeFormattedText
                        text={res.answer}
                        validReferences={validSourceRefSet}
                        onCitationClick={handleCitationClick}
                      />
                    </div>

                    {/* Execution Metrics */}
                    <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                          <span>Execution Steps</span>
                          <InfoHelp topicId="agentMaxSteps" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                          {res.stepsExecuted} / {latestSnapshot.maxSteps}
                        </div>
                      </div>
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                          <span>Tool Calls</span>
                          <InfoHelp topicId="toolCallBudget" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                          {res.totalToolCalls} / {MAX_SINGLE_AGENT_TOOL_CALLS}
                        </div>
                      </div>
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                          <span>Time Taken</span>
                          <InfoHelp topicId="agentDeadline" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                          {formatDuration(res.durationMs)}
                        </div>
                      </div>
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="text-[11px] text-[#94a3b8]">AI Model</div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#e2e8f0] truncate">
                          {res.model ?? '—'}
                        </div>
                      </div>
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                          <span>Document Scope</span>
                          <InfoHelp topicId="knowledgeBase" />
                        </div>
                        <div className="mt-0.5 text-xs text-[#e2e8f0] truncate">
                          {res.knowledgeBaseId
                            ? latestSnapshot.kbName ?? `${res.knowledgeBaseId.slice(0, 8)}…`
                            : 'None'}
                        </div>
                      </div>
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                          <span>Cited Sources</span>
                          <InfoHelp topicId="citedSources" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                          {res.sourceReferences.length}
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setShowRawJson((prev) => !prev)}
                        aria-expanded={showRawJson}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
                      >
                        {showRawJson ? (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {showRawJson ? 'Hide Raw Response JSON' : 'Inspect Raw Response JSON'}
                      </button>
                    </div>

                    {showRawJson ? (
                      <JsonViewer data={res} title="Single Agent Response" />
                    ) : null}
                  </CardContent>
                </Card>

                {/* Step-by-Step Tool Trace */}
                <section aria-label="Step-by-step execution details" className="space-y-3">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                    <span>Step-by-Step Execution Details ({res.trace.length})</span>
                    <InfoHelp topicId="executionTrace" />
                  </h3>
                  <AgentTraceViewer trace={res.trace} />
                </section>

                {/* Citations & Retrieved Sources */}
                <AgentSourcesPanel
                  sources={res.sources}
                  sourceReferences={res.sourceReferences}
                  highlightedReference={highlightedRef}
                  setCardRef={(ref, el) => {
                    if (el) {
                      sourceCardRefs.current.set(ref, el);
                    } else {
                      sourceCardRefs.current.delete(ref);
                    }
                  }}
                />
              </>
            );
          })()}
        </div>
      ) : null}
    </div>
  );
}
