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
  Workflow,
  Wrench,
} from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { isApiError } from '../../api';
import { useOptionalAuth } from '../../context/AuthContext';
import { useRunSingleAgent, useTools } from '../../hooks/useAgents';
import { useKnowledgeBases } from '../../hooks/useKnowledgeBases';
import {
  buildWorkflowFromSingleAgent,
  consumePendingAgentDemoTransfer,
  savePendingWorkflowTransfer,
} from '../../lib/workflowTransferStore';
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
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const auth = useOptionalAuth();
  const toolsQuery = useTools();
  const kbQuery = useKnowledgeBases();
  const runMutation = useRunSingleAgent();

  const abortRef = useRef<AbortController | null>(null);
  const runSequenceRef = useRef(0);
  const sourceCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const handledKbParamRef = useRef<string | null>(null);

  const [task, setTask] = useState('');
  const [selectedKbId, setSelectedKbId] = useState('');
  const [maxStepsInput, setMaxStepsInput] = useState(String(DEFAULT_MAX_AGENT_STEPS));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [urlKbWarning, setUrlKbWarning] = useState<string | null>(null);
  const [pendingKbSwitch, setPendingKbSwitch] = useState<{ id: string; name: string } | null>(null);
  const [kbPrefillNotice, setKbPrefillNotice] = useState<string | null>(null);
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

  const requestedKbId = searchParams.get('kbId')?.trim() ?? '';
  const requestedFrom = searchParams.get('from')?.trim() ?? '';
  const handledShowcaseRef = useRef(false);

  useEffect(() => {
    if (requestedFrom !== 'showcase' || handledShowcaseRef.current) {
      return;
    }
    handledShowcaseRef.current = true;
    const pending = consumePendingAgentDemoTransfer('single-agent', auth?.user?.id);
    if (!pending) return;

    setTask(pending.task);
    if (typeof pending.maxSteps === 'number') {
      setMaxStepsInput(String(pending.maxSteps));
    }
    setValidationErrors({});
    setKbPrefillNotice(
      `Loaded task from "${pending.sourceLabel}". Select an optional Knowledge Base or click Run AI Agent.`,
    );
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('from');
    setSearchParams(nextParams, { replace: true });
  }, [auth?.user?.id, requestedFrom, searchParams, setSearchParams]);

  useEffect(() => {
    if (!requestedKbId) {
      handledKbParamRef.current = null;
      return;
    }
    if (kbQuery.isLoading || kbQuery.isError) {
      return;
    }
    if (handledKbParamRef.current === requestedKbId) {
      return;
    }
    handledKbParamRef.current = requestedKbId;

    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('kbId');
    setSearchParams(nextParams, { replace: true });

    const matchedKb = kbQuery.knowledgeBaseMap.get(requestedKbId);
    if (!matchedKb) {
      setUrlKbWarning(
        'The linked Knowledge Base could not be found or is not accessible in your account.',
      );
      setPendingKbSwitch(null);
      setKbPrefillNotice(null);
      return;
    }

    setUrlKbWarning(null);
    const hasUnsavedDraft =
      task.trim().length > 0 || (selectedKbId !== '' && selectedKbId !== matchedKb.id);

    if (hasUnsavedDraft && selectedKbId !== matchedKb.id) {
      setPendingKbSwitch({ id: matchedKb.id, name: matchedKb.name });
      return;
    }

    setSelectedKbId(matchedKb.id);
    setKbPrefillNotice(`Pre-selected Knowledge Base "${matchedKb.name}" from your link.`);
  }, [
    kbQuery.isError,
    kbQuery.isLoading,
    kbQuery.knowledgeBaseMap,
    requestedKbId,
    searchParams,
    selectedKbId,
    setSearchParams,
    task,
  ]);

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

  const handleSendToWorkflow = () => {
    const parsedSteps = Number.parseInt(maxStepsInput, 10);
    const safeSteps =
      Number.isFinite(parsedSteps) && parsedSteps >= 1
        ? parsedSteps
        : DEFAULT_MAX_AGENT_STEPS;
    const definition = buildWorkflowFromSingleAgent({
      task,
      maxSteps: safeSteps,
      knowledgeBaseId: selectedKbId || undefined,
      kbName: selectedKb?.name,
    });
    savePendingWorkflowTransfer(
      definition,
      'Single Agent Configuration',
      auth?.user?.id,
    );
    navigate('/workflows?from=agent');
  };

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
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EDE9FE] text-[#635BDB]">
                <Bot className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>Single AI Agent Configuration</span>
              <InfoHelp topicId="aiAgent" />
            </CardTitle>
            <CardDescription>
              Give one autonomous agent a task and an optional document knowledge base. The
              agent chooses which active tools to call step by step up to your configured limit.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          <form noValidate onSubmit={handleSubmit} className="space-y-5">
            {urlKbWarning ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FED7AA] bg-[#FFEDD5]/75 px-3 py-2 text-xs text-[#9A3412]"
              >
                <span>{urlKbWarning}</span>
                <button
                  type="button"
                  onClick={() => setUrlKbWarning(null)}
                  className="text-[11px] font-medium underline hover:text-[#7C2D12] cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            ) : null}

            {pendingKbSwitch ? (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C7D2FE] bg-[#EDE9FE]/65 px-3 py-2 text-xs text-[#1E293B]"
              >
                <span>
                  A linked Knowledge Base (<strong>{pendingKbSwitch.name}</strong>) was requested.
                  Replace your current Knowledge Base selection while preserving your draft?
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setSelectedKbId(pendingKbSwitch.id);
                      setKbPrefillNotice(
                        `Switched Knowledge Base to "${pendingKbSwitch.name}".`,
                      );
                      setPendingKbSwitch(null);
                    }}
                  >
                    Apply Knowledge Base
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setPendingKbSwitch(null)}
                  >
                    Keep Current
                  </Button>
                </div>
              </div>
            ) : null}

            {kbPrefillNotice ? (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#A7F3D0] bg-[#D1FAE5]/70 px-3 py-2 text-xs text-[#065F46]"
              >
                <span>{kbPrefillNotice}</span>
                <button
                  type="button"
                  onClick={() => setKbPrefillNotice(null)}
                  className="text-[11px] font-medium underline hover:text-[#047857] cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            ) : null}

            {/* Two-column Configuration Bento: 1. Task Configuration | 2. Capabilities & Tools */}
            <div className="grid gap-5 lg:grid-cols-12 items-start">
              {/* Area 1: Task Configuration */}
              <div className="lg:col-span-7 space-y-4">
                <div className="space-y-2">
                  <Textarea
                    label="Task Instruction"
                    helpTopicId="agentTask"
                    placeholder="Example: Read the available company policy documents and summarize the employee leave rules."
                    rows={5}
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
                    <span className="text-[#64748B]">Try an example prompt:</span>
                    {EXAMPLE_TASKS.map((ex, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={runMutation.isPending}
                        onClick={() => {
                          setTask(ex);
                          setValidationErrors((prev) => ({ ...prev, task: undefined }));
                        }}
                        className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 text-[#334155] hover:border-[#C7D2FE] hover:bg-[#EDE9FE]/45 hover:text-[#5145CD] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {idx === 0 ? 'Fill Business Report Example' : 'Fill Policy Research Example'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Advanced Execution Settings */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
                  <button
                    type="button"
                    aria-expanded={showAdvanced}
                    onClick={() => setShowAdvanced((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left text-xs font-medium text-[#334155] hover:text-[#1E293B] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Settings2 className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                      <span>Execution Limits &amp; Safety Bounds</span>
                      <span className="font-mono text-[11px] text-[#64748B]">
                        (Max {maxStepsInput || DEFAULT_MAX_AGENT_STEPS} steps ·{' '}
                        {MAX_SINGLE_AGENT_DURATION_SECONDS}s)
                      </span>
                    </span>
                    {showAdvanced ? (
                      <ChevronDown className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                    )}
                  </button>

                  {showAdvanced ? (
                    <div className="border-t border-[#E2E8F0] bg-[#FFFFFF] rounded-b-xl p-4 space-y-4">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Input
                          type="number"
                          min={1}
                          max={MAX_AGENT_STEPS_LIMIT}
                          step={1}
                          label="Maximum Execution Steps"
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

                        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1.5">
                          <div className="flex items-center gap-1.5 font-semibold text-[#1E293B]">
                            <ShieldCheck
                              className="h-3.5 w-3.5 text-[#059669]"
                              aria-hidden="true"
                            />
                            <span>Fixed Backend Safety Limits (Read-Only)</span>
                          </div>
                          <ul className="space-y-1 text-[11px] text-[#64748B]">
                            <li>
                              Max tool calls per run:{' '}
                              <code className="font-mono text-[#1E293B]">
                                {MAX_SINGLE_AGENT_TOOL_CALLS}
                              </code>
                            </li>
                            <li>
                              Max execution time:{' '}
                              <code className="font-mono text-[#1E293B]">
                                {MAX_SINGLE_AGENT_DURATION_SECONDS} seconds
                              </code>
                            </li>
                            <li>
                              Tool output context cap:{' '}
                              <code className="font-mono text-[#1E293B]">
                                {MAX_TOOL_RESULT_CHARS.toLocaleString()} chars
                              </code>
                            </li>
                          </ul>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Area 2: Agent Capabilities & Tools */}
              <div className="lg:col-span-5 space-y-4">
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <div className="flex-1 min-w-0">
                      <Select
                        label="Documents Agent Can Access (Knowledge Base Scope)"
                        helpTopicId="knowledgeBase"
                        placeholder="No knowledge base (general tools only)"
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
                    <div className="rounded-xl border border-[#C7D2FE] bg-[#EDE9FE]/55 px-3.5 py-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#1E293B] flex items-center gap-1.5">
                          <Database className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                          {selectedKb.name}
                        </span>
                        <span className="font-mono text-[11px] font-medium text-[#5145CD]">
                          {selectedKb.documentCount} docs · {selectedKb.chunkCount} segments
                        </span>
                      </div>
                      {selectedKb.description ? (
                        <p className="text-[11px] text-[#475569]">{selectedKb.description}</p>
                      ) : null}
                      {selectedKb.documentCount === 0 ? (
                        <p className="text-[11px] font-medium text-[#9A3412]">
                          Warning: This knowledge base currently has 0 documents. Upload files first
                          if your task depends on document facts.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {/* Dynamic Active Tools Preview (honest backend tool scoping) */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#1E293B]">
                      <Wrench className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                      <span>Tools Active for This Single-Agent Run</span>
                      <InfoHelp topicId="toolRegistry" />
                    </div>
                    <span className="text-[11px] font-medium text-[#475569]">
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
                    <div className="grid gap-2">
                      {registeredTools.map((tool) => {
                        const meta = getToolPresentation(tool.name);
                        const isActive = !tool.requiresKnowledgeBase || Boolean(selectedKbId);
                        return (
                          <div
                            key={tool.name}
                            className={`rounded-xl border px-3 py-2 text-xs flex items-start justify-between gap-2 transition-colors ${
                              isActive
                                ? 'border-[#A7F3D0] bg-[#FFFFFF]'
                                : 'border-[#E2E8F0] bg-[#F0F2F8]/80 opacity-75'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-[#1E293B]">
                                {meta.friendlyName}
                              </div>
                              <div className="text-[11px] text-[#64748B] line-clamp-1">
                                {tool.description}
                              </div>
                            </div>
                            <StatusIndicator
                              status={isActive ? 'completed' : 'neutral'}
                              label={isActive ? 'Active' : 'Needs KB'}
                              showDot={false}
                              className="whitespace-nowrap shrink-0"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <p className="text-[11px] text-[#64748B] flex items-start gap-1.5">
                    <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      The single-agent endpoint lets Gemini choose automatically among active tools
                      and enables document tools only when a knowledge base is linked. To restrict
                      specific tools per agent, use Multi-Agent Teams.
                    </span>
                  </p>
                </div>
              </div>
            </div>

            {/* Loading Feedback */}
            {runMutation.isPending ? (
              <div
                role="status"
                className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#BFDBFE] bg-[#DBEAFE]/65 p-4 text-xs"
              >
                <div className="flex items-start gap-3">
                  <LoadingSpinner size="sm" label="Running single agent" className="mt-0.5 shrink-0" />
                  <div className="space-y-1">
                    <div className="font-semibold text-[#1E3A8A]">
                      Agent is executing tools and reasoning…
                    </div>
                    <p className="text-[#1E40AF]">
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
                className="rounded-xl border border-[#FED7AA] bg-[#FFEDD5]/75 px-4 py-3 text-xs text-[#9A3412]"
              >
                Stopped waiting for the response in your browser. Note: Stopping the frontend
                request does not cancel already-started work or Gemini API usage on the backend.
                Check{' '}
                <Link to="/executions" className="underline font-semibold text-[#7C2D12]">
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
                  className="rounded-xl border border-[#FED7AA] bg-[#FFEDD5]/75 p-4 space-y-2 text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="h-4 w-4 text-[#D97706] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <div className="font-semibold text-[#7C2D12]">
                        Connection interrupted — check Activity History before retrying
                      </div>
                      <p className="text-[#9A3412] leading-relaxed">
                        The browser lost connection or timed out waiting for the agent. Do not
                        automatically resubmit before checking{' '}
                        <Link to="/executions" className="underline font-semibold">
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

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={handleSendToWorkflow}
                leftIcon={<Workflow className="h-4 w-4" />}
              >
                Use in Workflow
              </Button>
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
        <Card className="border-[#FED7AA] bg-[#FFEDD5]/45">
          <CardHeader className="border-[#FED7AA]">
            <div>
              <CardTitle className="flex items-center gap-2 text-[#9A3412]">
                <AlertTriangle className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                <span>Progress Completed Before Stopping</span>
                <StatusIndicator status="warning" label="Partial Execution" showDot={false} />
              </CardTitle>
              <CardDescription className="text-[#9A3412]">
                Although execution failed on a later step, completed tool steps and retrieved
                sources were preserved.
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-4 text-xs">
              <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2">
                <div className="text-[#64748B]">Partial Status</div>
                <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">{partialFailure.status}</div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2">
                <div className="text-[#64748B]">Steps Executed</div>
                <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                  {partialFailure.stepsExecuted}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2">
                <div className="text-[#64748B]">Tool Calls</div>
                <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                  {partialFailure.totalToolCalls}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2">
                <div className="text-[#64748B]">Time Taken</div>
                <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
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
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <CopyButton value={res.answer} label="Copy Answer" />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handleSendToWorkflow}
                        leftIcon={<Workflow className="h-3.5 w-3.5" />}
                      >
                        Use in Workflow
                      </Button>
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
                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                      <SafeFormattedText
                        text={res.answer}
                        validReferences={validSourceRefSet}
                        onCitationClick={handleCitationClick}
                      />
                    </div>

                    {/* Execution Metrics */}
                    <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <span>Execution Steps</span>
                          <InfoHelp topicId="agentMaxSteps" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                          {res.stepsExecuted} / {latestSnapshot.maxSteps}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <span>Tool Calls</span>
                          <InfoHelp topicId="toolCallBudget" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                          {res.totalToolCalls} / {MAX_SINGLE_AGENT_TOOL_CALLS}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <span>Time Taken</span>
                          <InfoHelp topicId="agentDeadline" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                          {formatDuration(res.durationMs)}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="text-[11px] text-[#64748B]">AI Model</div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#334155] truncate">
                          {res.model ?? '—'}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <span>Document Scope</span>
                          <InfoHelp topicId="knowledgeBase" />
                        </div>
                        <div className="mt-0.5 text-xs text-[#1E293B] truncate">
                          {res.knowledgeBaseId
                            ? latestSnapshot.kbName ?? `${res.knowledgeBaseId.slice(0, 8)}…`
                            : 'None'}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <span>Cited Sources</span>
                          <InfoHelp topicId="citedSources" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                          {res.sourceReferences.length}
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setShowRawJson((prev) => !prev)}
                        aria-expanded={showRawJson}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#635BDB] hover:text-[#5145CD] cursor-pointer"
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
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#64748B]">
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
