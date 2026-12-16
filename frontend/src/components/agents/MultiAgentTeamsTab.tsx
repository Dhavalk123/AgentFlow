import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Info,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { isApiError } from '../../api';
import { useOptionalAuth } from '../../context/AuthContext';
import {
  useAgentTeamTemplates,
  useRunAgentTeam,
  useTools,
  useValidateAgentTeam,
} from '../../hooks/useAgents';
import { useKnowledgeBases } from '../../hooks/useKnowledgeBases';
import {
  buildTeamDefinitionPayload,
  DEFAULT_TEAM_AGENT_STEPS,
  deleteSavedTeamPresetFromStorage,
  generateUniqueAgentId,
  getAgentStatusMeta,
  getToolPresentation,
  isUncertainExecutionError,
  loadSavedTeamsFromStorage,
  MAX_AGENT_ID_LENGTH,
  MAX_AGENT_INSTRUCTIONS_LENGTH,
  MAX_AGENT_NAME_LENGTH,
  MAX_AGENT_ROLE_LENGTH,
  MAX_HANDOFF_CONTEXT_CHARS,
  MAX_HANDOFF_ENTRY_CHARS,
  MAX_TEAM_AGENT_STEPS,
  MAX_TEAM_AGENTS,
  MAX_TEAM_AGGREGATE_ITERATIONS,
  MAX_TEAM_AGGREGATE_TOOL_CALLS,
  MAX_TEAM_DESCRIPTION_LENGTH,
  MAX_TEAM_DURATION_SECONDS,
  MAX_TEAM_NAME_LENGTH,
  MAX_TEAM_TASK_LENGTH,
  parseImportedTeamJson,
  reorderTeamMembers,
  type SavedTeamPreset,
  saveTeamPresetToStorage,
  serializeTeamValidationKey,
  templateToEditableTeam,
  validateTeamDraftClient,
  ZERO_UUID_SENTINEL,
} from '../../lib/agentUtils';
import { formatDuration, formatTimestamp } from '../../lib/executionUtils';
import type {
  AgentTeamDefinitionSchema,
  AgentTeamMemberSchema,
  AgentTeamRunResponse,
  AgentTeamValidateResponse,
  ToolSchema,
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
  CopyButton,
  InfoHelp,
  Input,
  JsonViewer,
  LoadingSpinner,
  Modal,
  Select,
  Skeleton,
  StatusIndicator,
  Textarea,
} from '../ui';
import { AgentSourcesPanel } from './AgentSourcesPanel';
import { AgentTraceViewer } from './AgentTraceViewer';
import { SafeFormattedText } from './SafeFormattedText';

function createInitialCustomTeam(): AgentTeamDefinitionSchema {
  return {
    name: 'Custom Sequential Team',
    description: 'Two-agent team combining analysis and concise summarization.',
    agents: [
      {
        id: 'extractor',
        name: 'Information Extractor',
        role: 'Structured Fact Extractor',
        instructions:
          'Extract key entities, figures, dates, and main points from the task accurately.',
        allowedTools: ['extract_structured_data'],
        maxSteps: 3,
      },
      {
        id: 'summarizer',
        name: 'Summary Writer',
        role: 'Executive Summarizer',
        instructions:
          'Review the extracted findings and produce a concise, clear summary.',
        allowedTools: ['summarize_text'],
        maxSteps: 2,
      },
    ],
  };
}

interface TeamExecutionSnapshot {
  submittedTeam: AgentTeamDefinitionSchema;
  submittedTask: string;
  kbName: string | null;
  response: AgentTeamRunResponse;
}

export function MultiAgentTeamsTab() {
  const templatesQuery = useAgentTeamTemplates();
  const toolsQuery = useTools();
  const kbQuery = useKnowledgeBases();
  const validateMutation = useValidateAgentTeam();
  const runMutation = useRunAgentTeam();

  const abortRef = useRef<AbortController | null>(null);
  const runSequenceRef = useRef(0);
  const sourceCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const [teamDraft, setTeamDraft] = useState<AgentTeamDefinitionSchema>(
    createInitialCustomTeam,
  );
  const [task, setTask] = useState('');
  const [activeTemplateNote, setActiveTemplateNote] = useState<string | null>(null);
  const [showClientValidation, setShowClientValidation] = useState(false);

  const [lastValidation, setLastValidation] = useState<{
    key: string;
    result: AgentTeamValidateResponse;
  } | null>(null);

  const auth = useOptionalAuth();
  const authUserId = auth?.user?.id;
  const [savedTeams, setSavedTeams] = useState<SavedTeamPreset[]>(() =>
    loadSavedTeamsFromStorage(authUserId),
  );
  useEffect(() => {
    setSavedTeams(loadSavedTeamsFromStorage(authUserId));
  }, [authUserId]);
  const [showSavedDrawer, setShowSavedDrawer] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  const [latestRun, setLatestRun] = useState<TeamExecutionSnapshot | null>(null);
  const [expandedMembers, setExpandedMembers] = useState<Record<string, boolean>>({});
  const [expandedHandoffs, setExpandedHandoffs] = useState<Record<string, boolean>>({});
  const [highlightedRef, setHighlightedRef] = useState<string | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const [stoppedByClientNotice, setStoppedByClientNotice] = useState(false);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const registeredTools = toolsQuery.data?.tools ?? [];
  const toolsByName = useMemo(() => {
    const map = new Map<string, ToolSchema>();
    for (const t of registeredTools) {
      map.set(t.name, t);
    }
    return map;
  }, [registeredTools]);

  const kbSelectOptions = useMemo(
    () =>
      kbQuery.knowledgeBases.map((kb) => ({
        value: kb.id,
        label: `${kb.name} (${kb.documentCount} docs, ${kb.chunkCount} segments)`,
      })),
    [kbQuery.knowledgeBases],
  );

  const currentValidationKey = useMemo(
    () => serializeTeamValidationKey(teamDraft),
    [teamDraft],
  );
  const isValidationCurrent =
    lastValidation !== null && lastValidation.key === currentValidationKey;
  const isValidationOutdated =
    lastValidation !== null && lastValidation.key !== currentValidationKey;

  const clientValidation = useMemo(
    () =>
      validateTeamDraftClient({
        team: teamDraft,
        task,
        toolsByName,
      }),
    [teamDraft, task, toolsByName],
  );

  const handleUseTemplate = (templateId: string) => {
    const tpl = (templatesQuery.data?.templates ?? []).find((t) => t.id === templateId);
    if (!tpl || runMutation.isPending) {
      return;
    }
    const editable = templateToEditableTeam(tpl);
    setTeamDraft(editable);
    setLastValidation(null);
    validateMutation.reset();
    setShowClientValidation(false);
    setLocalNotice(null);

    if (tpl.requiresKnowledgeBase) {
      setActiveTemplateNote(
        `Loaded "${tpl.title}". This team uses document tools — select a Knowledge Base before validating or running.`,
      );
    } else {
      setActiveTemplateNote(
        `Loaded "${tpl.title}". Enter a task below and click Run Team.`,
      );
    }
  };

  const handleUpdateMember = (
    idx: number,
    patch: Partial<AgentTeamMemberSchema>,
  ) => {
    setTeamDraft((prev) => ({
      ...prev,
      agents: prev.agents.map((m, i) => (i === idx ? { ...m, ...patch } : m)),
    }));
  };

  const handleToggleMemberTool = (idx: number, toolName: string) => {
    setTeamDraft((prev) => ({
      ...prev,
      agents: prev.agents.map((m, i) => {
        if (i !== idx) {
          return m;
        }
        const exists = m.allowedTools.includes(toolName);
        return {
          ...m,
          allowedTools: exists
            ? m.allowedTools.filter((t) => t !== toolName)
            : [...m.allowedTools, toolName],
        };
      }),
    }));
  };

  const handleAddMember = () => {
    if (teamDraft.agents.length >= MAX_TEAM_AGENTS) {
      return;
    }
    const newId = generateUniqueAgentId(teamDraft.agents.map((a) => a.id));
    setTeamDraft((prev) => ({
      ...prev,
      agents: [
        ...prev.agents,
        {
          id: newId,
          name: `Agent ${prev.agents.length + 1}`,
          role: 'Specialist Reviewer',
          instructions:
            'Review the previous outputs, verify accuracy, and prepare the next response.',
          allowedTools: [],
          maxSteps: DEFAULT_TEAM_AGENT_STEPS,
        },
      ],
    }));
  };

  const handleRemoveMember = (idx: number) => {
    if (teamDraft.agents.length <= 1) {
      return;
    }
    setTeamDraft((prev) => ({
      ...prev,
      agents: prev.agents.filter((_, i) => i !== idx),
    }));
  };

  const handleMoveMember = (idx: number, direction: 'up' | 'down') => {
    setTeamDraft((prev) => ({
      ...prev,
      agents: reorderTeamMembers(prev.agents, idx, direction),
    }));
  };

  const handleValidateTeam = async () => {
    setShowClientValidation(true);
    if (!clientValidation.validForValidate) {
      return;
    }
    const payload = buildTeamDefinitionPayload(teamDraft);
    const key = JSON.stringify(payload);
    try {
      const res = await validateMutation.mutateAsync(payload);
      setLastValidation({ key, result: res });
    } catch {
      setLastValidation(null);
    }
  };

  const handleSaveLocally = () => {
    setShowClientValidation(true);
    if (!clientValidation.validForValidate) {
      return;
    }
    const next = saveTeamPresetToStorage(teamDraft, authUserId);
    setSavedTeams(next);
    setLocalNotice(
      `Saved "${teamDraft.name.trim()}" locally on this browser. Local presets are not synced across devices.`,
    );
  };

  const handleLoadSaved = (preset: SavedTeamPreset) => {
    const def = preset.definition;
    const kbMissing =
      Boolean(def.knowledgeBaseId) &&
      !kbQuery.isPending &&
      !kbQuery.knowledgeBaseMap.has(def.knowledgeBaseId!);

    setTeamDraft({
      ...def,
      ...(kbMissing ? { knowledgeBaseId: undefined } : {}),
    });
    setLastValidation(null);
    validateMutation.reset();
    setShowSavedDrawer(false);

    if (kbMissing) {
      setLocalNotice(
        `Loaded "${def.name}". Note: its previously linked knowledge base no longer exists — select a valid knowledge base if needed.`,
      );
    } else {
      setLocalNotice(`Loaded "${def.name}" from this device.`);
    }
  };

  const handleDeleteSaved = (presetId: string) => {
    setSavedTeams(deleteSavedTeamPresetFromStorage(presetId, authUserId));
  };

  const handleImportJson = () => {
    const parsed = parseImportedTeamJson(importJsonText);
    if (!parsed.valid || !parsed.definition) {
      setImportError(parsed.error ?? 'Invalid team JSON.');
      return;
    }
    const cleanDef = { ...parsed.definition };
    if (cleanDef.knowledgeBaseId === ZERO_UUID_SENTINEL) {
      delete cleanDef.knowledgeBaseId;
    }
    setTeamDraft(cleanDef);
    setLastValidation(null);
    validateMutation.reset();
    setImportError(null);
    setImportJsonText('');
    setImportModalOpen(false);
    setLocalNotice(
      `Imported "${cleanDef.name}". Review the agents and click Validate Team before running.`,
    );
  };

  const handleStopWaiting = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setStoppedByClientNotice(true);
    }
  };

  const handleRunTeam = async (event: FormEvent) => {
    event.preventDefault();
    if (runMutation.isPending || validateMutation.isPending) {
      return;
    }

    setShowClientValidation(true);
    if (!clientValidation.validForRun) {
      return;
    }

    const teamPayload = buildTeamDefinitionPayload(teamDraft);
    const key = JSON.stringify(teamPayload);

    // Ensure the exact current team configuration validates cleanly on backend before launching Gemini run.
    if (!isValidationCurrent) {
      try {
        const valRes = await validateMutation.mutateAsync(teamPayload);
        setLastValidation({ key, result: valRes });
      } catch {
        setLastValidation(null);
        return;
      }
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSequenceRef.current;

    setStoppedByClientNotice(false);
    setHighlightedRef(null);
    setShowRawJson(false);

    const kbName = teamPayload.knowledgeBaseId
      ? kbQuery.knowledgeBaseMap.get(teamPayload.knowledgeBaseId)?.name ?? null
      : null;

    try {
      const response = await runMutation.mutateAsync({
        payload: {
          team: teamPayload,
          task: task.trim(),
        },
        signal: controller.signal,
      });

      if (!controller.signal.aborted && runSequenceRef.current === seq) {
        setLatestRun({
          submittedTeam: teamPayload,
          submittedTask: task.trim(),
          kbName,
          response,
        });
        const initialExpanded: Record<string, boolean> = {};
        if (response.agentResults.length > 0) {
          initialExpanded[response.agentResults[response.agentResults.length - 1].agentId] =
            true;
        }
        setExpandedMembers(initialExpanded);
        setExpandedHandoffs({});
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

  const validSourceRefSet = useMemo(
    () =>
      new Set(
        (latestRun?.response.sources ?? [])
          .map((s) => s.reference)
          .filter((r): r is string => Boolean(r)),
      ),
    [latestRun],
  );

  const handleCitationClick = (ref: string) => {
    setHighlightedRef(ref);
    const targetEl = sourceCardRefs.current.get(ref);
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      targetEl.focus({ preventScroll: true });
    }
  };

  const templates = templatesQuery.data?.templates ?? [];

  return (
    <div className="space-y-6">
      {/* 1. Team Templates Gallery */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#818cf8]" aria-hidden="true" />
              <span>Team Templates</span>
            </CardTitle>
            <CardDescription>
              Load a pre-configured multi-agent team into the editor below. Templates do not run
              until you click Run Team.
            </CardDescription>
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={templatesQuery.isFetching}
            onClick={() => {
              void templatesQuery.refetch();
            }}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </CardHeader>

        <CardContent>
          {templatesQuery.isPending && templates.length === 0 ? (
            <div className="grid gap-4 md:grid-cols-3">
              {Array.from({ length: 3 }).map((_, idx) => (
                <Skeleton key={idx} className="h-40 w-full" />
              ))}
            </div>
          ) : null}

          {templatesQuery.isError && templates.length === 0 ? (
            <FriendlyErrorCard
              error={templatesQuery.error}
              resourceLabel="Team templates"
              onRetry={() => {
                void templatesQuery.refetch();
              }}
            />
          ) : null}

          {templates.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-3">
              {templates.map((tpl) => (
                <Card key={tpl.id} variant="elevated" className="flex flex-col justify-between">
                  <CardContent className="p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#f8fafc]">{tpl.title}</h3>
                      <StatusIndicator
                        status={tpl.requiresKnowledgeBase ? 'accent' : 'completed'}
                        label={tpl.requiresKnowledgeBase ? 'Needs KB' : 'General'}
                        showDot={false}
                      />
                    </div>

                    <p className="text-xs text-[#94a3b8] leading-relaxed">{tpl.description}</p>

                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[#cbd5e1]">
                        Sequential Order ({tpl.definition.agents.length} agents):
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-[11px]">
                        {tpl.definition.agents.map((a, idx) => (
                          <span key={a.id} className="inline-flex items-center gap-1">
                            <span className="rounded bg-[#0f172a] border border-[rgba(148,163,184,0.18)] px-1.5 py-0.5 text-[#e2e8f0]">
                              {a.role}
                            </span>
                            {idx < tpl.definition.agents.length - 1 ? (
                              <ArrowRight className="h-3 w-3 text-[#64748b]" aria-hidden="true" />
                            ) : null}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="pt-1">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="w-full"
                        disabled={runMutation.isPending}
                        onClick={() => handleUseTemplate(tpl.id)}
                      >
                        Use Template
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {activeTemplateNote ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-[rgba(129,140,248,0.3)] bg-[rgba(129,140,248,0.1)] px-4 py-2.5 text-xs text-[#e0e7ff]"
        >
          <span>{activeTemplateNote}</span>
          <button
            type="button"
            onClick={() => setActiveTemplateNote(null)}
            className="text-[#c7d2fe] hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {localNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-[rgba(16,185,129,0.28)] bg-[rgba(16,185,129,0.08)] px-4 py-2.5 text-xs text-[#d1fae5]"
        >
          <span>{localNotice}</span>
          <button
            type="button"
            onClick={() => setLocalNotice(null)}
            className="text-[#a7f3d0] hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* 2. Team Configuration Form */}
      <Card variant="elevated">
        <CardHeader>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#818cf8]" aria-hidden="true" />
                <span>Team Configuration</span>
              </CardTitle>
              {isValidationCurrent ? (
                <StatusIndicator status="completed" label="Validated" showDot={false} />
              ) : isValidationOutdated ? (
                <StatusIndicator
                  status="warning"
                  label="Validation Outdated"
                  showDot={false}
                />
              ) : null}
            </div>
            <CardDescription>
              Configure a sequential team of 1–{MAX_TEAM_AGENTS} specialized agents. Each agent
              can restrict its own tools while inheriting the shared team knowledge base scope.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowSavedDrawer((prev) => !prev)}
            >
              Saved on Device ({savedTeams.length})
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleSaveLocally}
              leftIcon={<Save className="h-3.5 w-3.5" />}
            >
              Save Locally
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setImportError(null);
                setImportModalOpen(true);
              }}
              leftIcon={<Upload className="h-3.5 w-3.5" />}
            >
              Import JSON
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setExportModalOpen(true)}
              leftIcon={<Download className="h-3.5 w-3.5" />}
            >
              Export JSON
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          {/* Saved Local Configurations Panel */}
          {showSavedDrawer ? (
            <div className="rounded-lg border border-[rgba(148,163,184,0.2)] bg-[#0b1120] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold text-[#f8fafc]">
                    <span>Saved Teams on This Device</span>
                    <InfoHelp topicId="localPresets" />
                  </h4>
                  <p className="text-[11px] text-[#94a3b8]">
                    Stored locally in this browser (not synced across devices and never stores
                    credentials or outputs).
                  </p>
                </div>
              </div>

              {savedTeams.length === 0 ? (
                <p className="text-xs text-[#64748b]">
                  No team configurations saved on this device yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {savedTeams.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#f8fafc] truncate">
                          {item.definition.name}
                        </div>
                        <div className="text-[11px] text-[#94a3b8]">
                          {item.definition.agents.length} agents · Saved{' '}
                          {formatTimestamp(item.savedAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => handleLoadSaved(item)}
                        >
                          Load
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete saved team ${item.definition.name}`}
                          onClick={() => handleDeleteSaved(item.id)}
                          leftIcon={<Trash2 className="h-3.5 w-3.5 text-[#f43f5e]" />}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          <form noValidate onSubmit={handleRunTeam} className="space-y-6">
            {/* Team Metadata & Task */}
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Team Name"
                value={teamDraft.name}
                disabled={runMutation.isPending}
                error={showClientValidation ? clientValidation.teamErrors.name : undefined}
                hint={`${teamDraft.name.trim().length} / ${MAX_TEAM_NAME_LENGTH} characters`}
                onChange={(e) =>
                  setTeamDraft((prev) => ({ ...prev, name: e.target.value }))
                }
              />

              <Select
                label="Shared Knowledge Base Scope (Optional)"
                helpTopicId="knowledgeBase"
                placeholder="None — general tools only"
                value={teamDraft.knowledgeBaseId ?? ''}
                options={kbSelectOptions}
                disabled={runMutation.isPending || kbQuery.isError}
                error={
                  showClientValidation ? clientValidation.teamErrors.knowledgeBaseId : undefined
                }
                hint="Inherited by any team member allowed to use document tools."
                onChange={(e) =>
                  setTeamDraft((prev) => ({
                    ...prev,
                    knowledgeBaseId: e.target.value || undefined,
                  }))
                }
              />
            </div>

            <Input
              label="Team Description (Optional)"
              value={teamDraft.description ?? ''}
              disabled={runMutation.isPending}
              error={showClientValidation ? clientValidation.teamErrors.description : undefined}
              hint={`${(teamDraft.description ?? '').trim().length} / ${MAX_TEAM_DESCRIPTION_LENGTH} characters`}
              onChange={(e) =>
                setTeamDraft((prev) => ({ ...prev, description: e.target.value }))
              }
            />

            <Textarea
              label="Team Task Instruction"
              helpTopicId="agentTask"
              placeholder="Example: Analyze Q4 release notes: extract metrics, identify risks, and write a concise executive brief."
              rows={3}
              value={task}
              disabled={runMutation.isPending}
              error={showClientValidation ? clientValidation.taskError : undefined}
              hint={`${task.trim().length.toLocaleString()} / ${MAX_TEAM_TASK_LENGTH.toLocaleString()} characters`}
              onChange={(e) => setTask(e.target.value)}
            />

            {/* Sequential Pipeline Visualizer */}
            <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0b1120]/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#e2e8f0]">
                  <span>Sequential Execution Order</span>
                  <InfoHelp topicId="sequentialExecution" />
                  <InfoHelp topicId="agentHandoff" />
                </span>
                <span className="text-[11px] text-[#94a3b8]">
                  Runs sequentially; bounded output passes forward ({MAX_HANDOFF_ENTRY_CHARS} chars/agent,{' '}
                  {MAX_HANDOFF_CONTEXT_CHARS.toLocaleString()} chars total)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {teamDraft.agents.map((member, idx) => (
                  <div key={`${member.id}-${idx}`} className="inline-flex items-center gap-2">
                    <div className="rounded-md border border-[rgba(129,140,248,0.3)] bg-[#0f172a] px-2.5 py-1.5 space-y-0.5">
                      <div className="font-semibold text-[#f8fafc] flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-[#818cf8]">#{idx + 1}</span>
                        <span>{member.name || member.id}</span>
                      </div>
                      <div className="text-[10px] text-[#94a3b8]">
                        {member.role || 'Role unset'} · {member.maxSteps ?? DEFAULT_TEAM_AGENT_STEPS}{' '}
                        steps
                      </div>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 text-[#64748b] shrink-0" aria-hidden="true" />
                  </div>
                ))}
                <div className="rounded-md border border-[rgba(16,185,129,0.3)] bg-[rgba(16,185,129,0.1)] px-2.5 py-1.5 font-semibold text-[#6ee7b7]">
                  Final Result
                </div>
              </div>
            </div>

            {/* Editable Agent Cards */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                    Team Agents ({teamDraft.agents.length} / {MAX_TEAM_AGENTS})
                  </h3>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={teamDraft.agents.length >= MAX_TEAM_AGENTS || runMutation.isPending}
                  onClick={handleAddMember}
                  leftIcon={<Plus className="h-3.5 w-3.5" />}
                >
                  Add Agent
                </Button>
              </div>

              {showClientValidation && clientValidation.teamErrors.agents ? (
                <p className="text-xs text-[#fda4af]">{clientValidation.teamErrors.agents}</p>
              ) : null}

              <div className="space-y-4">
                {teamDraft.agents.map((member, idx) => {
                  const memberErr = showClientValidation
                    ? clientValidation.memberErrors[idx]
                    : undefined;

                  return (
                    <Card key={idx} className="border-[rgba(148,163,184,0.2)]">
                      <CardContent className="p-4 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(148,163,184,0.12)] pb-3">
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-[rgba(129,140,248,0.16)] border border-[rgba(129,140,248,0.3)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#c7d2fe]">
                              Agent #{idx + 1}
                            </span>
                            <span className="text-sm font-semibold text-[#f8fafc]">
                              {member.name || member.id}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`Move agent ${member.name || member.id} up`}
                              disabled={idx === 0 || runMutation.isPending}
                              onClick={() => handleMoveMember(idx, 'up')}
                              leftIcon={<ArrowUp className="h-3.5 w-3.5" />}
                            >
                              Move Up
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`Move agent ${member.name || member.id} down`}
                              disabled={
                                idx === teamDraft.agents.length - 1 || runMutation.isPending
                              }
                              onClick={() => handleMoveMember(idx, 'down')}
                              leftIcon={<ArrowDown className="h-3.5 w-3.5" />}
                            >
                              Move Down
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`Remove agent ${member.name || member.id}`}
                              disabled={teamDraft.agents.length <= 1 || runMutation.isPending}
                              onClick={() => handleRemoveMember(idx)}
                              leftIcon={<Trash2 className="h-3.5 w-3.5 text-[#f43f5e]" />}
                            >
                              Remove
                            </Button>
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <Input
                            label="Agent ID"
                            monospace
                            maxLength={MAX_AGENT_ID_LENGTH}
                            value={member.id}
                            disabled={runMutation.isPending}
                            error={memberErr?.id}
                            onChange={(e) => handleUpdateMember(idx, { id: e.target.value })}
                          />
                          <Input
                            label="Agent Name"
                            maxLength={MAX_AGENT_NAME_LENGTH}
                            value={member.name}
                            disabled={runMutation.isPending}
                            error={memberErr?.name}
                            onChange={(e) => handleUpdateMember(idx, { name: e.target.value })}
                          />
                          <Input
                            label="Role"
                            helpTopicId="agentRoles"
                            maxLength={MAX_AGENT_ROLE_LENGTH}
                            value={member.role}
                            disabled={runMutation.isPending}
                            error={memberErr?.role}
                            onChange={(e) => handleUpdateMember(idx, { role: e.target.value })}
                          />
                          <Input
                            type="number"
                            min={1}
                            max={MAX_TEAM_AGENT_STEPS}
                            step={1}
                            label={`Max Steps (1–${MAX_TEAM_AGENT_STEPS})`}
                            helpTopicId="agentMaxSteps"
                            value={String(member.maxSteps ?? DEFAULT_TEAM_AGENT_STEPS)}
                            disabled={runMutation.isPending}
                            error={memberErr?.maxSteps}
                            onChange={(e) => {
                              const parsed = Number(e.target.value);
                              handleUpdateMember(idx, {
                                maxSteps: Number.isNaN(parsed) ? 0 : Math.trunc(parsed),
                              });
                            }}
                          />
                        </div>

                        <Textarea
                          label="Instructions"
                          helpTopicId="agentInstructions"
                          rows={2}
                          value={member.instructions}
                          disabled={runMutation.isPending}
                          error={memberErr?.instructions}
                          hint={`${member.instructions.trim().length} / ${MAX_AGENT_INSTRUCTIONS_LENGTH.toLocaleString()} characters`}
                          onChange={(e) =>
                            handleUpdateMember(idx, { instructions: e.target.value })
                          }
                        />

                        {/* Explicit Allowed Tools Selection */}
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#cbd5e1]">
                              <span>Allowed Tools ({member.allowedTools.length} selected)</span>
                              <InfoHelp topicId="allowedTools" />
                            </span>
                            <span className="text-[11px] text-[#64748b]">
                              Enforced strictly by server; empty = synthesis/reasoning only
                            </span>
                          </div>

                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                            {registeredTools.map((tool) => {
                              const checked = member.allowedTools.includes(tool.name);
                              const toolMeta = getToolPresentation(tool.name);
                              const missingKb =
                                tool.requiresKnowledgeBase && !teamDraft.knowledgeBaseId;

                              return (
                                <label
                                  key={tool.name}
                                  className={`flex items-start gap-2 rounded-md border p-2.5 text-xs cursor-pointer transition-colors ${
                                    checked
                                      ? missingKb
                                        ? 'border-[rgba(245,158,11,0.45)] bg-[rgba(245,158,11,0.08)]'
                                        : 'border-[rgba(129,140,248,0.45)] bg-[rgba(129,140,248,0.1)]'
                                      : 'border-[rgba(148,163,184,0.16)] bg-[#0b1120]/60 hover:border-[rgba(148,163,184,0.3)]'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={runMutation.isPending}
                                    onChange={() => handleToggleMemberTool(idx, tool.name)}
                                    className="mt-0.5 accent-[#818cf8]"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-medium text-[#f1f5f9]">
                                      {toolMeta.friendlyName}
                                    </div>
                                    {tool.requiresKnowledgeBase ? (
                                      <span
                                        className={`text-[10px] ${
                                          missingKb ? 'text-[#fcd34d]' : 'text-[#94a3b8]'
                                        }`}
                                      >
                                        {missingKb ? 'Requires Team KB' : 'Uses Team KB'}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] text-[#64748b]">General</span>
                                    )}
                                  </div>
                                </label>
                              );
                            })}
                          </div>

                          {memberErr?.allowedTools ? (
                            <p className="text-xs text-[#fda4af]">{memberErr.allowedTools}</p>
                          ) : null}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>

            {/* Client Warnings & Fixed Safety Limits */}
            <div className="rounded-lg border border-[rgba(148,163,184,0.14)] bg-[#0b1120] p-3.5 text-xs space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-[#cbd5e1]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#10b981]" aria-hidden="true" />
                <span>Fixed Backend Team Safety Budgets (Read-Only)</span>
                <InfoHelp topicId="multiAgentTeam" />
                <InfoHelp topicId="agentDeadline" />
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-[#94a3b8]">
                <span>Max agents: {MAX_TEAM_AGENTS}</span>
                <span>Max steps/agent: {MAX_TEAM_AGENT_STEPS}</span>
                <span>Max aggregate steps: {MAX_TEAM_AGGREGATE_ITERATIONS}</span>
                <span>Max aggregate tool calls: {MAX_TEAM_AGGREGATE_TOOL_CALLS}</span>
                <span>Max duration: {MAX_TEAM_DURATION_SECONDS}s</span>
                <span>
                  Handoff caps: {MAX_HANDOFF_ENTRY_CHARS}/agent,{' '}
                  {MAX_HANDOFF_CONTEXT_CHARS.toLocaleString()} total
                </span>
              </div>
              {clientValidation.warnings.map((w) => (
                <p key={w} className="text-[11px] text-[#fcd34d]">
                  Warning: {w}
                </p>
              ))}
            </div>

            {/* Backend Validation Output */}
            {validateMutation.isError ? (
              <FriendlyErrorCard
                error={validateMutation.error}
                resourceLabel="Team validation"
              />
            ) : null}

            {lastValidation ? (
              <div
                className={`rounded-lg border px-4 py-3 text-xs space-y-1.5 ${
                  isValidationOutdated
                    ? 'border-[rgba(245,158,11,0.34)] bg-[rgba(245,158,11,0.08)] text-[#fde68a]'
                    : 'border-[rgba(16,185,129,0.32)] bg-[rgba(16,185,129,0.08)] text-[#d1fae5]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {isValidationOutdated
                        ? 'Previous validation outdated — configuration changed'
                        : `Team validated (${lastValidation.result.agentCount} agents: ${lastValidation.result.agentIds.join(', ')})`}
                    </span>
                  </div>
                </div>
                {lastValidation.result.warnings.map((warn) => (
                  <p key={warn} className="text-[11px] text-[#fcd34d]">
                    Server warning: {warn}
                  </p>
                ))}
              </div>
            ) : null}

            {/* Loading State */}
            {runMutation.isPending ? (
              <div
                role="status"
                className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-[rgba(56,189,248,0.3)] bg-[rgba(56,189,248,0.08)] p-4 text-xs"
              >
                <div className="flex items-start gap-3">
                  <LoadingSpinner size="sm" label="Running multi-agent team" className="mt-0.5 shrink-0" />
                  <div className="space-y-1">
                    <div className="font-semibold text-[#e0f2fe]">
                      Executing sequential multi-agent pipeline…
                    </div>
                    <p className="text-[#bae6fd]/85">
                      Each specialist runs in sequence and passes bounded handoff context to the
                      next agent (server deadline: {MAX_TEAM_DURATION_SECONDS}s max). Results
                      appear together when execution finishes.
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={handleStopWaiting}
                  leftIcon={<Square className="h-3 w-3" />}
                >
                  Stop Waiting
                </Button>
              </div>
            ) : null}

            {stoppedByClientNotice ? (
              <div
                role="status"
                className="rounded-lg border border-[rgba(245,158,11,0.32)] bg-[rgba(245,158,11,0.08)] px-4 py-3 text-xs text-[#fde68a]"
              >
                Stopped waiting in browser. Backend execution and Gemini usage may continue;
                inspect{' '}
                <Link to="/executions" className="underline font-medium text-[#fef3c7]">
                  Activity History
                </Link>{' '}
                for the final outcome.
              </div>
            ) : null}

            {/* Run Mutation Error */}
            {runMutation.isError &&
            !(isApiError(runMutation.error) && runMutation.error.isAborted) ? (
              isUncertainExecutionError(runMutation.error) ? (
                <div
                  role="alert"
                  className="rounded-lg border border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.08)] p-4 text-xs text-[#fde68a]"
                >
                  Connection interrupted before team completion arrived. Check{' '}
                  <Link to="/executions" className="underline font-medium">
                    Activity History
                  </Link>{' '}
                  before running the team again.
                </div>
              ) : (
                <FriendlyErrorCard
                  error={runMutation.error}
                  resourceLabel="Multi-agent team execution"
                />
              )
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="secondary"
                size="md"
                loading={validateMutation.isPending}
                disabled={runMutation.isPending}
                onClick={() => {
                  void handleValidateTeam();
                }}
              >
                Validate Team
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={runMutation.isPending}
                disabled={validateMutation.isPending}
                leftIcon={<Play className="h-4 w-4" />}
              >
                {runMutation.isPending ? 'Running Team…' : 'Run Team'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 3. Team Execution Results */}
      {latestRun ? (
        <div className="space-y-6">
          {(() => {
            const res = latestRun.response;
            const statusMeta = getAgentStatusMeta(res.status);
            const isPartial = res.status !== 'completed';
            const unexecutedAgents = latestRun.submittedTeam.agents.slice(res.agentResults.length);
            const lastModel =
              [...res.agentResults].reverse().find((m) => m.model)?.model ?? null;
            const completedAgentCount = res.agentResults.filter(
              (m) => m.status === 'completed',
            ).length;
            const failedAgentCount = res.agentResults.filter(
              (m) => m.status !== 'completed',
            ).length;

            const stepBudgetPct = Math.min(
              100,
              Math.round((res.totalStepsExecuted / MAX_TEAM_AGGREGATE_ITERATIONS) * 100),
            );
            const toolBudgetPct = Math.min(
              100,
              Math.round((res.totalToolCalls / MAX_TEAM_AGGREGATE_TOOL_CALLS) * 100),
            );
            const timeBudgetPct = Math.min(
              100,
              Math.round((res.durationMs / (MAX_TEAM_DURATION_SECONDS * 1000)) * 100),
            );

            return (
              <>
                <Card
                  variant="elevated"
                  className={
                    isPartial ? 'border-[rgba(245,158,11,0.4)]' : undefined
                  }
                >
                  <CardHeader>
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle>
                          {isPartial ? 'Partial Team Result' : 'Team Result'} — {res.teamName}
                        </CardTitle>
                        <StatusIndicator status={statusMeta.tone} label={statusMeta.label} />
                      </div>
                      <CardDescription className="break-words">
                        {statusMeta.description} · Task: &ldquo;{latestRun.submittedTask}&rdquo;
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <CopyButton value={res.finalAnswer} label="Copy Output" />
                      <Link
                        to="/executions"
                        className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                      >
                        <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Activity History</span>
                      </Link>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-5">
                    {res.error ? (
                      <div
                        role="alert"
                        className="flex items-start gap-2.5 rounded-lg border border-[rgba(244,63,94,0.34)] bg-[rgba(244,63,94,0.08)] p-3.5 text-xs text-[#fecdd3]"
                      >
                        <AlertTriangle
                          className="h-4 w-4 text-[#f43f5e] shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <div>
                          <div className="font-mono text-[11px] text-[#fda4af]">
                            {res.error.code}
                          </div>
                          <p className="mt-0.5">{res.error.message}</p>
                        </div>
                      </div>
                    ) : null}

                    <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0b1120] p-4">
                      <SafeFormattedText
                        text={res.finalAnswer}
                        validReferences={validSourceRefSet}
                        onCitationClick={handleCitationClick}
                      />
                    </div>

                    {/* Metrics & Budget Usage */}
                    <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="text-[11px] text-[#94a3b8]">Agents Executed</div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                          {res.agentsExecuted} / {latestRun.submittedTeam.agents.length}
                        </div>
                        <div className="text-[10px] text-[#64748b]">
                          {completedAgentCount} completed · {failedAgentCount} stopped
                        </div>
                      </div>
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                          <span>Aggregate Steps</span>
                          <InfoHelp topicId="agentMaxSteps" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                          {res.totalStepsExecuted} / {MAX_TEAM_AGGREGATE_ITERATIONS}
                        </div>
                        <div className="mt-1 h-1 rounded-full bg-[#131c31] overflow-hidden">
                          <div
                            className="h-full bg-[#818cf8]"
                            style={{ width: `${stepBudgetPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                          <span>Total Tool Calls</span>
                          <InfoHelp topicId="toolCallBudget" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                          {res.totalToolCalls} / {MAX_TEAM_AGGREGATE_TOOL_CALLS}
                        </div>
                        <div className="mt-1 h-1 rounded-full bg-[#131c31] overflow-hidden">
                          <div
                            className="h-full bg-[#38bdf8]"
                            style={{ width: `${toolBudgetPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                          <span>Time vs Budget</span>
                          <InfoHelp topicId="agentDeadline" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                          {formatDuration(res.durationMs)}
                        </div>
                        <div className="mt-1 h-1 rounded-full bg-[#131c31] overflow-hidden">
                          <div
                            className="h-full bg-[#10b981]"
                            style={{ width: `${timeBudgetPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="text-[11px] text-[#94a3b8]">AI Model</div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#e2e8f0] truncate">
                          {lastModel ?? '—'}
                        </div>
                      </div>
                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                          <span>Cited Sources</span>
                          <InfoHelp topicId="sharedCitations" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                          {res.sourceReferences.length}
                        </div>
                        <div className="text-[10px] text-[#64748b] truncate">
                          {res.knowledgeBaseId
                            ? latestRun.kbName ?? `${res.knowledgeBaseId.slice(0, 8)}…`
                            : 'No KB scope'}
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
                        {showRawJson ? 'Hide Raw Team Response JSON' : 'Inspect Raw Team Response JSON'}
                      </button>
                    </div>

                    {showRawJson ? (
                      <JsonViewer data={res} title="Multi-Agent Team Response" />
                    ) : null}
                  </CardContent>
                </Card>

                {/* Per-Agent Sequential Results & Handoffs */}
                <section aria-label="Per-agent execution breakdown" className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                    Agent-by-Agent Execution &amp; Handoffs ({res.agentResults.length} executed
                    {unexecutedAgents.length > 0 ? `, ${unexecutedAgents.length} not executed` : ''})
                  </h3>

                  <div className="space-y-3">
                    {res.agentResults.map((member, idx) => {
                      const mStatus = getAgentStatusMeta(member.status);
                      const isOpen = Boolean(expandedMembers[member.agentId]);
                      const handoffOpen = Boolean(expandedHandoffs[member.agentId]);
                      const hm = member.handoffMetadata;

                      return (
                        <Card key={member.agentId} variant="elevated">
                          <CardContent className="p-4 space-y-3">
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded bg-[#0f172a] border border-[rgba(148,163,184,0.2)] px-2 py-0.5 font-mono text-[11px] text-[#94a3b8]">
                                    Step #{idx + 1}
                                  </span>
                                  <span className="text-sm font-semibold text-[#f8fafc]">
                                    {member.name}
                                  </span>
                                  <span className="text-xs text-[#94a3b8]">({member.role})</span>
                                  <StatusIndicator status={mStatus.tone} label={mStatus.label} />
                                </div>
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#94a3b8]">
                                  <span>Steps: {member.stepsExecuted}</span>
                                  <span>Tool calls: {member.totalToolCalls}</span>
                                  <span>Time: {formatDuration(member.durationMs)}</span>
                                  <span>
                                    Tools:{' '}
                                    {member.allowedTools.length > 0
                                      ? member.allowedTools.join(', ')
                                      : 'None (reasoning only)'}
                                  </span>
                                </div>
                              </div>

                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                aria-expanded={isOpen}
                                onClick={() =>
                                  setExpandedMembers((prev) => ({
                                    ...prev,
                                    [member.agentId]: !prev[member.agentId],
                                  }))
                                }
                              >
                                {isOpen ? 'Collapse' : 'Inspect Output & Trace'}
                              </Button>
                            </div>

                            {member.error ? (
                              <div className="rounded border border-[rgba(244,63,94,0.3)] bg-[rgba(244,63,94,0.08)] px-3 py-2 text-xs text-[#fecdd3]">
                                <span className="font-mono text-[11px] text-[#fda4af] mr-2">
                                  {member.error.code}
                                </span>
                                {member.error.message}
                              </div>
                            ) : null}

                            {hm ? (
                              <div className="rounded-md border border-[rgba(129,140,248,0.24)] bg-[#0f172a] px-3 py-2 text-xs">
                                <button
                                  type="button"
                                  aria-expanded={handoffOpen}
                                  onClick={() =>
                                    setExpandedHandoffs((prev) => ({
                                      ...prev,
                                      [member.agentId]: !prev[member.agentId],
                                    }))
                                  }
                                  className="w-full flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer"
                                >
                                  <span className="inline-flex items-center gap-2 font-medium text-[#c7d2fe]">
                                    <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    <span>
                                      Information Passed From Previous Agents:{' '}
                                      <code className="font-mono text-[#e2e8f0]">
                                        {hm.includedAgentIds.join(', ')}
                                      </code>
                                    </span>
                                  </span>
                                  <span className="inline-flex items-center gap-2">
                                    <span className="font-mono text-[11px] text-[#94a3b8]">
                                      {hm.handoffCharacters.toLocaleString()} /{' '}
                                      {MAX_HANDOFF_CONTEXT_CHARS.toLocaleString()} chars
                                    </span>
                                    {hm.truncated ? (
                                      <StatusIndicator
                                        status="warning"
                                        label="Truncated"
                                        showDot={false}
                                      />
                                    ) : null}
                                  </span>
                                </button>

                                {handoffOpen ? (
                                  <div className="mt-2 pt-2 border-t border-[rgba(148,163,184,0.14)] space-y-1.5 text-[11px] text-[#cbd5e1]">
                                    <div>
                                      Sending agent(s):{' '}
                                      <code className="font-mono">
                                        {hm.includedAgentIds.join(', ')}
                                      </code>{' '}
                                      &rarr; Receiving agent:{' '}
                                      <code className="font-mono">{member.agentId}</code>
                                    </div>
                                      <div>
                                        <span className="inline-flex items-center gap-1">
                                          <span>Original characters:</span>
                                          <InfoHelp topicId="originalHandoffChars" />
                                        </span>{' '}
                                        <code className="font-mono">{hm.originalCharacters}</code> ·
                                        {hm.entryBoundedCharacters !== undefined &&
                                        hm.entryBoundedCharacters !== null ? (
                                          <>
                                            {' '}
                                            <span className="inline-flex items-center gap-1">
                                              <span>After per-agent cap:</span>
                                              <InfoHelp topicId="entryBoundedChars" />
                                            </span>{' '}
                                            <code className="font-mono">
                                              {hm.entryBoundedCharacters}
                                            </code>{' '}
                                            ·
                                          </>
                                        ) : null}{' '}
                                        <span className="inline-flex items-center gap-1">
                                          <span>Passed handoff characters:</span>
                                          <InfoHelp topicId="transmittedHandoffChars" />
                                        </span>{' '}
                                        <code className="font-mono">{hm.handoffCharacters}</code> ·
                                        Truncated:{' '}
                                        <code className="font-mono">{String(hm.truncated)}</code>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#94a3b8]">
                                        <span className="inline-flex items-center gap-1">
                                          <span>Per-agent capped:</span>
                                          <InfoHelp topicId="individualAggregateTruncation" />
                                          <code className="font-mono text-[#cbd5e1]">
                                            {String(Boolean(hm.entryTruncated))}
                                          </code>
                                        </span>
                                        <span>·</span>
                                        <span>
                                          Aggregate capped:{' '}
                                          <code className="font-mono text-[#cbd5e1]">
                                            {String(Boolean(hm.aggregateTruncated))}
                                          </code>
                                        </span>
                                      </div>
                                  </div>
                                ) : null}
                              </div>
                            ) : null}

                            {isOpen ? (
                              <div className="space-y-4 pt-2 border-t border-[rgba(148,163,184,0.12)]">
                                {member.answer ? (
                                  <div className="space-y-1.5">
                                    <div className="flex items-center justify-between">
                                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                                        Agent Output
                                      </span>
                                      <CopyButton value={member.answer} label="Copy" />
                                    </div>
                                    <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0b1120] p-3">
                                      <SafeFormattedText
                                        text={member.answer}
                                        validReferences={validSourceRefSet}
                                        onCitationClick={handleCitationClick}
                                      />
                                    </div>
                                  </div>
                                ) : null}

                                <div className="space-y-2">
                                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                                    Tool Execution Trace ({member.trace.length})
                                  </div>
                                  <AgentTraceViewer trace={member.trace} />
                                </div>
                              </div>
                            ) : null}
                          </CardContent>
                        </Card>
                      );
                    })}

                    {/* Explicit Unexecuted Agents */}
                    {unexecutedAgents.map((skipped, sIdx) => (
                      <Card
                        key={skipped.id}
                        className="border-dashed border-[rgba(148,163,184,0.22)] bg-[#0b1120]/50 opacity-80"
                      >
                        <CardContent className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[11px] text-[#64748b]">
                                Step #{res.agentResults.length + sIdx + 1}
                              </span>
                              <span className="font-semibold text-[#cbd5e1]">
                                {skipped.name}
                              </span>
                              <span className="text-[#94a3b8]">({skipped.role})</span>
                            </div>
                            <p className="text-[11px] text-[#64748b]">
                              Did not run because an earlier agent stopped execution.
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <StatusIndicator status="neutral" label="Not Executed" showDot={false} />
                            <InfoHelp topicId="unexecutedAgents" />
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </section>

                {/* Shared Citations */}
                <AgentSourcesPanel
                  sources={res.sources}
                  sourceReferences={res.sourceReferences}
                  highlightedReference={highlightedRef}
                  contextNote="Citations are tracked canonically across the entire sequential team so [Source N] labels remain consistent across agents."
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

      {/* Import Team JSON Modal */}
      <Modal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="Import Team JSON"
        description="Paste a valid AgentTeamDefinition JSON object. Imported teams are validated before running and are never executed automatically."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setImportModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleImportJson}>
              Import Definition
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Textarea
            label="Team JSON Payload"
            monospace
            rows={10}
            placeholder='{"name": "My Team", "agents": [...]}'
            value={importJsonText}
            error={importError ?? undefined}
            onChange={(e) => {
              setImportJsonText(e.target.value);
              if (importError) {
                setImportError(null);
              }
            }}
          />
        </div>
      </Modal>

      {/* Export Team JSON Modal */}
      <Modal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        title="Export Team JSON"
        description="Copy or archive this portable team configuration. Local storage only; never includes credentials."
        footer={
          <Button variant="secondary" size="sm" onClick={() => setExportModalOpen(false)}>
            Close
          </Button>
        }
      >
        <JsonViewer
          data={buildTeamDefinitionPayload(teamDraft)}
          title="AgentTeamDefinition JSON"
          maxHeightClassName="max-h-96"
        />
      </Modal>
    </div>
  );
}
