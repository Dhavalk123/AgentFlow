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
  Workflow,
} from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { isApiError } from '../../api';
import { useOptionalAuth } from '../../context/AuthContext';
import {
  useAgentTeamTemplates,
  useDeleteSavedAgentTeamInAccount,
  useRunAgentTeam,
  useSaveAgentTeamToAccount,
  useSavedAgentTeams,
  useTools,
  useUpdateSavedAgentTeamInAccount,
  useValidateAgentTeam,
} from '../../hooks/useAgents';
import { useKnowledgeBases } from '../../hooks/useKnowledgeBases';
import {
  buildWorkflowFromAgentTeam,
  consumePendingAgentDemoTransfer,
  savePendingWorkflowTransfer,
} from '../../lib/workflowTransferStore';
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
import {
  describeFriendlyBackendError,
  formatDuration,
  formatTimestamp,
} from '../../lib/executionUtils';
import type {
  AgentTeamDefinitionSchema,
  AgentTeamMemberSchema,
  AgentTeamRunResponse,
  AgentTeamValidateResponse,
  SavedAgentTeamResponse,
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
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const templatesQuery = useAgentTeamTemplates();
  const toolsQuery = useTools();
  const kbQuery = useKnowledgeBases();
  const validateMutation = useValidateAgentTeam();
  const runMutation = useRunAgentTeam();
  const savedAccountQuery = useSavedAgentTeams();
  const saveAccountMutation = useSaveAgentTeamToAccount();
  const updateAccountMutation = useUpdateSavedAgentTeamInAccount();
  const deleteAccountMutation = useDeleteSavedAgentTeamInAccount();
  const handledKbParamRef = useRef<string | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [limitsExpanded, setLimitsExpanded] = useState(false);
  const [expandedConfigMembers, setExpandedConfigMembers] = useState<Set<number>>(
    () => new Set([0]),
  );
  const [urlKbWarning, setUrlKbWarning] = useState<string | null>(null);
  const [pendingKbSwitch, setPendingKbSwitch] = useState<{ id: string; name: string } | null>(null);
  const [kbPrefillNotice, setKbPrefillNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const runSequenceRef = useRef(0);
  const sourceCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const [teamDraft, setTeamDraft] = useState<AgentTeamDefinitionSchema>(
    createInitialCustomTeam,
  );
  const [task, setTask] = useState('');
  const [activeTemplateNote, setActiveTemplateNote] = useState<string | null>(null);
  const [activeTemplateSampleTask, setActiveTemplateSampleTask] = useState<string | null>(null);
  const [activeSavedTeamId, setActiveSavedTeamId] = useState<string | null>(null);
  const [importingLocalIds, setImportingLocalIds] = useState<Record<string, boolean>>({});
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
    setActiveSavedTeamId(null);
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

  const requestedKbId = searchParams.get('kbId')?.trim() ?? '';
  const requestedFrom = searchParams.get('from')?.trim() ?? '';
  const handledShowcaseRef = useRef(false);

  useEffect(() => {
    if (requestedFrom !== 'showcase' || handledShowcaseRef.current) {
      return;
    }
    handledShowcaseRef.current = true;
    const pending = consumePendingAgentDemoTransfer('agent-team', authUserId);
    if (!pending) return;

    if (pending.team) {
      setTeamDraft(structuredClone(pending.team));
      setExpandedConfigMembers(new Set([0]));
    }
    setTask(pending.task);
    setActiveSavedTeamId(null);
    setActiveTemplateSampleTask(pending.task);
    setLastValidation(null);
    validateMutation.reset();
    setLocalNotice(
      `Loaded team configuration from "${pending.sourceLabel}". Click Validate Team or Run Team when ready.`,
    );
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('from');
    setSearchParams(nextParams, { replace: true });
  }, [authUserId, requestedFrom, searchParams, setSearchParams, validateMutation]);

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
      task.trim().length > 0 ||
      teamDraft.name.trim() !== 'Custom Sequential Team' ||
      (Boolean(teamDraft.knowledgeBaseId) && teamDraft.knowledgeBaseId !== matchedKb.id);

    if (hasUnsavedDraft && teamDraft.knowledgeBaseId !== matchedKb.id) {
      setPendingKbSwitch({ id: matchedKb.id, name: matchedKb.name });
      return;
    }

    setTeamDraft((prev) => ({
      ...prev,
      knowledgeBaseId: matchedKb.id,
    }));
    setLastValidation(null);
    validateMutation.reset();
    setKbPrefillNotice(`Pre-selected shared Knowledge Base "${matchedKb.name}" from your link.`);
  }, [
    kbQuery.isError,
    kbQuery.isLoading,
    kbQuery.knowledgeBaseMap,
    requestedKbId,
    searchParams,
    setSearchParams,
    task,
    teamDraft.knowledgeBaseId,
    teamDraft.name,
    validateMutation,
  ]);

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
    setExpandedConfigMembers(new Set([0]));
    setActiveSavedTeamId(null);
    setActiveTemplateSampleTask(tpl.sampleTask ?? null);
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
        `Loaded "${tpl.title}". Enter a task or load the sample task below, then click Run Team.`,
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
    const newIndex = teamDraft.agents.length;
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
    setExpandedConfigMembers((prev) => {
      const next = new Set(prev);
      next.add(newIndex);
      return next;
    });
  };

  const handleRemoveMember = (idx: number) => {
    if (teamDraft.agents.length <= 1) {
      return;
    }
    setTeamDraft((prev) => ({
      ...prev,
      agents: prev.agents.filter((_, i) => i !== idx),
    }));
    setExpandedConfigMembers((prev) => {
      const next = new Set<number>();
      for (const openIdx of prev) {
        if (openIdx < idx) {
          next.add(openIdx);
        } else if (openIdx > idx) {
          next.add(openIdx - 1);
        }
      }
      if (next.size === 0) {
        next.add(0);
      }
      return next;
    });
  };

  const handleMoveMember = (idx: number, direction: 'up' | 'down') => {
    setTeamDraft((prev) => ({
      ...prev,
      agents: reorderTeamMembers(prev.agents, idx, direction),
    }));
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    setExpandedConfigMembers((prev) => {
      if (targetIdx < 0) return prev;
      const next = new Set(prev);
      const aOpen = prev.has(idx);
      const bOpen = prev.has(targetIdx);
      if (aOpen) next.add(targetIdx);
      else next.delete(targetIdx);
      if (bOpen) next.add(idx);
      else next.delete(idx);
      return next;
    });
  };

  const handleToggleMemberExpanded = (idx: number) => {
    setExpandedConfigMembers((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
  };

  const handleSendToWorkflow = () => {
    const teamPayload = buildTeamDefinitionPayload(teamDraft);
    const definition = buildWorkflowFromAgentTeam({
      task,
      team: teamPayload,
    });
    savePendingWorkflowTransfer(
      definition,
      `Agent Team "${teamPayload.name}"`,
      authUserId,
    );
    navigate('/workflows?from=team');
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

  const accountSavedTeams = savedAccountQuery.data?.teams ?? [];

  const handleSaveToAccount = async (saveAsNew = false) => {
    setShowClientValidation(true);
    if (!clientValidation.validForValidate) {
      return;
    }
    const payload = buildTeamDefinitionPayload(teamDraft);
    try {
      const saved =
        activeSavedTeamId && !saveAsNew
          ? await updateAccountMutation.mutateAsync({
              savedId: activeSavedTeamId,
              payload: { definition: payload },
            })
          : await saveAccountMutation.mutateAsync({ definition: payload });
      setActiveSavedTeamId(saved.id);
      setLocalNotice(
        activeSavedTeamId && !saveAsNew
          ? `Updated "${saved.name}" in your account.`
          : `Saved "${saved.name}" to your account (synced across sessions).`,
      );
    } catch (err) {
      const info = describeFriendlyBackendError(err, 'Save team');
      setLocalNotice(`${info.friendlyMessage} You can still save locally on this device.`);
    }
  };

  const handleLoadAccountSaved = (item: SavedAgentTeamResponse) => {
    const def = structuredClone(item.definition);
    const kbMissing = Boolean(item.knowledgeBaseMissing);
    if (kbMissing) {
      delete def.knowledgeBaseId;
    }
    setTeamDraft(def);
    setExpandedConfigMembers(new Set([0]));
    setActiveSavedTeamId(item.id);
    setLastValidation(null);
    validateMutation.reset();
    setShowSavedDrawer(false);
    setLocalNotice(
      kbMissing
        ? `Loaded "${item.name}". Note: its previously linked knowledge base was deleted — select a valid knowledge base if needed.`
        : `Loaded "${item.name}" from your account.`,
    );
  };

  const handleDeleteAccountSaved = async (savedId: string, name: string) => {
    try {
      await deleteAccountMutation.mutateAsync(savedId);
      if (activeSavedTeamId === savedId) {
        setActiveSavedTeamId(null);
      }
      setLocalNotice(`Removed "${name}" from your saved account teams.`);
    } catch (err) {
      const info = describeFriendlyBackendError(err, 'Delete saved team');
      setLocalNotice(info.friendlyMessage);
    }
  };

  const handleImportLocalTeamToAccount = async (preset: SavedTeamPreset) => {
    const payload = buildTeamDefinitionPayload(preset.definition);
    if (
      payload.knowledgeBaseId &&
      kbQuery.isSuccess &&
      !kbQuery.knowledgeBaseMap.has(payload.knowledgeBaseId)
    ) {
      delete payload.knowledgeBaseId;
    }
    setImportingLocalIds((prev) => ({ ...prev, [preset.id]: true }));
    try {
      const created = await saveAccountMutation.mutateAsync({ definition: payload });
      setLocalNotice(
        `Imported "${created.name}" into your account. Your local copy remains untouched.`,
      );
    } catch (err) {
      const info = describeFriendlyBackendError(err, 'Import local team');
      setLocalNotice(info.friendlyMessage);
    } finally {
      setImportingLocalIds((prev) => ({ ...prev, [preset.id]: false }));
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
    setExpandedConfigMembers(new Set([0]));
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
    setExpandedConfigMembers(new Set([0]));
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
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EDE9FE] text-[#635BDB]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>Team Templates</span>
            </CardTitle>
            <CardDescription>
              Load a pre-configured multi-agent team into the editor below. Templates do not run
              until you click Run Team.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={templatesOpen}
              onClick={() => setTemplatesOpen((prev) => !prev)}
              leftIcon={
                templatesOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )
              }
            >
              {templatesOpen ? 'Hide Templates' : 'Show Templates'}
            </Button>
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
          </div>
        </CardHeader>

        <CardContent className={templatesOpen ? undefined : 'hidden'}>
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
                <Card
                  key={tpl.id}
                  variant="interactive"
                  className="relative overflow-hidden flex flex-col justify-between"
                >
                  <div
                    aria-hidden="true"
                    className={`h-[3px] w-full ${
                      tpl.requiresKnowledgeBase
                        ? 'bg-gradient-to-r from-[#635BDB] via-[#8B5CF6] to-transparent'
                        : 'bg-gradient-to-r from-[#059669] via-[#10B981] to-transparent'
                    }`}
                  />
                  <CardContent className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#1E293B]">{tpl.title}</h3>
                        <StatusIndicator
                          status={tpl.requiresKnowledgeBase ? 'accent' : 'completed'}
                          label={tpl.requiresKnowledgeBase ? 'Needs KB' : 'General'}
                          showDot={false}
                        />
                      </div>

                      <p className="text-xs text-[#64748B] leading-relaxed">{tpl.description}</p>
                      {tpl.approachExplanation ? (
                        <p className="text-[11px] text-[#475569] leading-relaxed">
                          <strong className="text-[#1E293B]">Approach:</strong>{' '}
                          {tpl.approachExplanation}
                        </p>
                      ) : null}

                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-[#334155]">
                          Sequential Order ({tpl.definition.agents.length} agents):
                        </div>
                        <div className="flex flex-wrap items-center gap-1 text-[11px]">
                          {tpl.definition.agents.map((a, idx) => (
                            <span key={a.id} className="inline-flex items-center gap-1">
                              <span className="rounded-md bg-[#F0F2F8] border border-[#E2E8F0] px-1.5 py-0.5 text-[#1E293B]">
                                {a.role}
                              </span>
                              {idx < tpl.definition.agents.length - 1 ? (
                                <ArrowRight className="h-3 w-3 text-[#64748B]" aria-hidden="true" />
                              ) : null}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="pt-2">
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
          className="flex items-center justify-between gap-3 rounded-xl border border-[#C7D2FE] bg-[#EDE9FE]/65 px-4 py-2.5 text-xs text-[#312E81]"
        >
          <span>{activeTemplateNote}</span>
          <button
            type="button"
            onClick={() => setActiveTemplateNote(null)}
            className="text-[#5145CD] hover:text-[#312E81] font-medium cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {localNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#A7F3D0] bg-[#D1FAE5]/70 px-4 py-2.5 text-xs text-[#065F46]"
        >
          <span>{localNotice}</span>
          <button
            type="button"
            onClick={() => setLocalNotice(null)}
            className="text-[#047857] hover:text-[#065F46] font-medium cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* 2. Team Configuration Form */}
      <Card variant="elevated">
        <CardHeader>
          <div className="min-w-[200px] flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#635BDB]" aria-hidden="true" />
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

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowSavedDrawer((prev) => !prev)}
            >
              Saved ({accountSavedTeams.length + savedTeams.length})
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={saveAccountMutation.isPending || updateAccountMutation.isPending}
              onClick={() => void handleSaveToAccount(false)}
              leftIcon={<Save className="h-3.5 w-3.5" />}
            >
              {activeSavedTeamId ? 'Update Saved' : 'Save to Account'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleSaveLocally}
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
          {/* Saved Account + Device Teams Panel */}
          {showSavedDrawer ? (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-4">
              {/* Account Saved Teams */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-[#1E293B]">
                      Saved in Account ({accountSavedTeams.length}
                      {savedAccountQuery.data ? ` / ${savedAccountQuery.data.maxSaved}` : ''})
                    </h4>
                    <p className="text-[11px] text-[#64748B]">
                      Persisted to PostgreSQL under your account and validated against your tools &amp; KBs.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={saveAccountMutation.isPending}
                    onClick={() => void handleSaveToAccount(true)}
                  >
                    Save New to Account
                  </Button>
                </div>

                {savedAccountQuery.isError ? (
                  <p className="text-xs text-[#64748B]">
                    Account library unavailable in this view; device presets remain available below.
                  </p>
                ) : accountSavedTeams.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    No account-saved agent teams yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {accountSavedTeams.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-[#1E293B] truncate">
                              {item.name}
                            </span>
                            {activeSavedTeamId === item.id ? (
                              <span className="rounded bg-[#EDE9FE] px-1.5 py-0.5 text-[10px] font-semibold text-[#5145CD]">
                                Active
                              </span>
                            ) : null}
                            {item.knowledgeBaseMissing ? (
                              <span className="rounded bg-[#FFEDD5] px-1.5 py-0.5 text-[10px] font-medium text-[#9A3412]">
                                KB deleted
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            {item.definition.agents.length} agents · Updated{' '}
                            {formatTimestamp(item.updatedAt)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => handleLoadAccountSaved(item)}
                          >
                            Open
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete account team ${item.name}`}
                            disabled={deleteAccountMutation.isPending}
                            onClick={() => void handleDeleteAccountSaved(item.id, item.name)}
                            leftIcon={<Trash2 className="h-3.5 w-3.5 text-[#E11D48]" />}
                          >
                            Remove
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Device Local Presets */}
              <div className="border-t border-[#E2E8F0] pt-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
                      <span>Saved Teams on This Device ({savedTeams.length})</span>
                      <InfoHelp topicId="localPresets" />
                    </h4>
                    <p className="text-[11px] text-[#64748B]">
                      Stored locally in this browser. Import to Account copies a team without removing the local preset.
                    </p>
                  </div>
                </div>

                {savedTeams.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    No team configurations saved on this device yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {savedTeams.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#1E293B] truncate">
                            {item.definition.name}
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            {item.definition.agents.length} agents · Saved{' '}
                            {formatTimestamp(item.savedAt)}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                            loading={Boolean(importingLocalIds[item.id])}
                            onClick={() => void handleImportLocalTeamToAccount(item)}
                          >
                            Import to Account
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete saved team ${item.definition.name}`}
                            onClick={() => handleDeleteSaved(item.id)}
                            leftIcon={<Trash2 className="h-3.5 w-3.5 text-[#E11D48]" />}
                          >
                            Remove
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          <form noValidate onSubmit={handleRunTeam} className="space-y-6">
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
                  Apply it as this team&apos;s shared knowledge base without discarding your team draft?
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setTeamDraft((prev) => ({
                        ...prev,
                        knowledgeBaseId: pendingKbSwitch.id,
                      }));
                      setLastValidation(null);
                      validateMutation.reset();
                      setKbPrefillNotice(
                        `Switched shared Knowledge Base to "${pendingKbSwitch.name}".`,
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
                placeholder="No knowledge base (general tools only)"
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

            <div className="space-y-1.5">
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
              {activeTemplateSampleTask ? (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    disabled={runMutation.isPending}
                    onClick={() => setTask(activeTemplateSampleTask)}
                    className="rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 text-[#334155] hover:border-[#635BDB] hover:bg-[#EDE9FE]/45 hover:text-[#5145CD] cursor-pointer"
                  >
                    Load Sample Task
                  </button>
                  <span className="text-[#64748B]">Fills the sample task without running.</span>
                </div>
              ) : null}
            </div>

            {/* Sequential Pipeline Visualizer */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
                  <span>Sequential Execution Order</span>
                  <InfoHelp topicId="agentHandoff" />
                </span>
                <span className="text-[11px] text-[#64748B]">
                  Runs sequentially; bounded output passes forward ({MAX_HANDOFF_ENTRY_CHARS} chars/agent,{' '}
                  {MAX_HANDOFF_CONTEXT_CHARS.toLocaleString()} chars total)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {teamDraft.agents.map((member, idx) => (
                  <div key={`${member.id}-${idx}`} className="inline-flex items-center gap-2">
                    <div className="rounded-xl border border-[#C7D2FE] bg-[#FFFFFF] px-3 py-2 space-y-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                      <div className="font-semibold text-[#1E293B] flex items-center gap-1.5">
                        <span className="flex h-4 w-4 items-center justify-center rounded bg-[#EDE9FE] font-mono text-[10px] text-[#5145CD]">
                          {idx + 1}
                        </span>
                        <span>{member.name || member.id}</span>
                      </div>
                      <div className="text-[10px] text-[#64748B]">
                        {member.role || 'Role unset'} · {member.maxSteps ?? DEFAULT_TEAM_AGENT_STEPS}{' '}
                        steps
                      </div>
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {member.allowedTools.length > 0 ? (
                          member.allowedTools.map((t) => (
                            <span
                              key={t}
                              className="rounded bg-[#F0F2F8] px-1.5 py-0.5 font-mono text-[9.5px] text-[#475569]"
                            >
                              {getToolPresentation(t).friendlyName}
                            </span>
                          ))
                        ) : (
                          <span className="text-[9.5px] text-[#94A3B8]">Reasoning only</span>
                        )}
                      </div>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 text-[#635BDB] shrink-0" aria-hidden="true" />
                  </div>
                ))}
                <div className="rounded-xl border border-[#A7F3D0] bg-[#D1FAE5] px-3 py-2 font-semibold text-[#065F46]">
                  Final Result
                </div>
              </div>
            </div>

            {/* Editable Agent Cards */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                    Team Agents ({teamDraft.agents.length} / {MAX_TEAM_AGENTS})
                  </h3>
                  <InfoHelp topicId="agentRoles" ariaLabel="Learn about agent roles and setup" />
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
                <p className="text-xs text-[#BE123C]">{clientValidation.teamErrors.agents}</p>
              ) : null}

              <div className="space-y-3">
                {teamDraft.agents.map((member, idx) => {
                  const memberErr = showClientValidation
                    ? clientValidation.memberErrors[idx]
                    : undefined;
                  const hasMemberErr = Boolean(
                    memberErr && Object.values(memberErr).some(Boolean),
                  );
                  const isExpanded = expandedConfigMembers.has(idx);

                  return (
                    <Card
                      key={idx}
                      className={
                        hasMemberErr
                          ? 'border-[#FDA4AF]'
                          : 'border-[#E2E8F0]'
                      }
                    >
                      <CardContent className="p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} agent ${member.name || member.id}`}
                              onClick={() => handleToggleMemberExpanded(idx)}
                              className="inline-flex items-center gap-1.5 rounded-lg px-1 py-0.5 text-left hover:bg-[#F0F2F8] cursor-pointer"
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4 text-[#64748B] shrink-0" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="h-4 w-4 text-[#64748B] shrink-0" aria-hidden="true" />
                              )}
                              <span className="rounded-md bg-[#EDE9FE] border border-[#C7D2FE] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#5145CD]">
                                Agent #{idx + 1}
                              </span>
                              <span className="text-sm font-semibold text-[#1E293B]">
                                {member.name || member.id}
                              </span>
                            </button>

                            {!isExpanded ? (
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#64748B]">
                                {member.role ? (
                                  <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[#334155]">
                                    {member.role}
                                  </span>
                                ) : null}
                                <span>
                                  {member.maxSteps ?? DEFAULT_TEAM_AGENT_STEPS} steps
                                </span>
                                <span>·</span>
                                <span>
                                  {member.allowedTools.length}{' '}
                                  {member.allowedTools.length === 1 ? 'tool' : 'tools'}
                                </span>
                                {hasMemberErr ? (
                                  <StatusIndicator
                                    status="error"
                                    label="Needs attention"
                                    showDot={false}
                                  />
                                ) : null}
                              </div>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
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
                              leftIcon={<Trash2 className="h-3.5 w-3.5 text-[#E11D48]" />}
                            >
                              Remove
                            </Button>
                          </div>
                        </div>

                        {isExpanded ? (
                          <div className="mt-4 border-t border-[#E2E8F0] pt-4 space-y-4">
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
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#334155]">
                              <span>Allowed Tools ({member.allowedTools.length} selected)</span>
                              <InfoHelp topicId="allowedTools" ariaLabel="Learn about allowed agent tools" />
                            </span>
                            <span className="text-[11px] text-[#64748B]">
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
                                  className={`flex items-start gap-2 rounded-xl border p-2.5 text-xs cursor-pointer transition-colors ${
                                    checked
                                      ? missingKb
                                        ? 'border-[#FED7AA] bg-[#FFEDD5]/70'
                                        : 'border-[#C7D2FE] bg-[#EDE9FE]/70'
                                      : 'border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#CBD5E1]'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={runMutation.isPending}
                                    onChange={() => handleToggleMemberTool(idx, tool.name)}
                                    className="mt-0.5 accent-[#635BDB]"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-medium text-[#1E293B]">
                                      {toolMeta.friendlyName}
                                    </div>
                                    {tool.requiresKnowledgeBase ? (
                                      <span
                                        className={`text-[10px] ${
                                          missingKb ? 'text-[#9A3412] font-medium' : 'text-[#64748B]'
                                        }`}
                                      >
                                        {missingKb ? 'Requires Team KB' : 'Uses Team KB'}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] text-[#64748B]">General</span>
                                    )}
                                  </div>
                                </label>
                              );
                            })}
                          </div>

                          {memberErr?.allowedTools ? (
                            <p className="text-xs text-[#BE123C]">{memberErr.allowedTools}</p>
                          ) : null}
                        </div>
                          </div>
                        ) : null}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>

            {/* Compact Team Limits Summary with Expandable Details */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#059669] shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-[#1E293B]">Team Safety Limits</span>
                  <InfoHelp topicId="agentDeadline" />
                  <span className="text-[11px] text-[#64748B]">
                    {MAX_TEAM_AGENTS} agents max · {MAX_TEAM_AGENT_STEPS} steps/agent ·{' '}
                    {MAX_TEAM_AGGREGATE_ITERATIONS} total steps · {MAX_TEAM_AGGREGATE_TOOL_CALLS} tool calls ·{' '}
                    {MAX_TEAM_DURATION_SECONDS}s limit
                  </span>
                </div>
                <button
                  type="button"
                  aria-expanded={limitsExpanded}
                  onClick={() => setLimitsExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer shrink-0"
                >
                  {limitsExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{limitsExpanded ? 'Hide limits' : 'All limits'}</span>
                </button>
              </div>

              {limitsExpanded ? (
                <div className="grid gap-x-5 gap-y-1 sm:grid-cols-2 lg:grid-cols-3 border-t border-[#E2E8F0] pt-2 text-[11px] text-[#64748B]">
                  <span>Max agents per team: <strong className="font-mono text-[#1E293B]">{MAX_TEAM_AGENTS}</strong></span>
                  <span>Max steps per agent: <strong className="font-mono text-[#1E293B]">{MAX_TEAM_AGENT_STEPS}</strong></span>
                  <span>Max aggregate steps: <strong className="font-mono text-[#1E293B]">{MAX_TEAM_AGGREGATE_ITERATIONS}</strong></span>
                  <span>Max aggregate tool calls: <strong className="font-mono text-[#1E293B]">{MAX_TEAM_AGGREGATE_TOOL_CALLS}</strong></span>
                  <span>Max execution deadline: <strong className="font-mono text-[#1E293B]">{MAX_TEAM_DURATION_SECONDS}s</strong></span>
                  <span>Handoff caps: <strong className="font-mono text-[#1E293B]">{MAX_HANDOFF_ENTRY_CHARS}/agent · {MAX_HANDOFF_CONTEXT_CHARS.toLocaleString()} total</strong></span>
                </div>
              ) : null}

              {clientValidation.warnings.map((w) => (
                <p key={w} className="text-[11px] font-medium text-[#9A3412]">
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
                className={`rounded-xl border px-4 py-3 text-xs space-y-1.5 ${
                  isValidationOutdated
                    ? 'border-[#FED7AA] bg-[#FFEDD5]/75 text-[#9A3412]'
                    : 'border-[#A7F3D0] bg-[#D1FAE5]/70 text-[#065F46]'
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
                  <p key={warn} className="text-[11px] font-medium text-[#9A3412]">
                    Server warning: {warn}
                  </p>
                ))}
              </div>
            ) : null}

            {/* Loading State */}
            {runMutation.isPending ? (
              <div
                role="status"
                className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#BFDBFE] bg-[#DBEAFE]/65 p-4 text-xs"
              >
                <div className="flex items-start gap-3">
                  <LoadingSpinner size="sm" label="Running multi-agent team" className="mt-0.5 shrink-0" />
                  <div className="space-y-1">
                    <div className="font-semibold text-[#1E3A8A]">
                      Executing sequential multi-agent pipeline…
                    </div>
                    <p className="text-[#1E40AF]">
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
                className="rounded-xl border border-[#FED7AA] bg-[#FFEDD5]/75 px-4 py-3 text-xs text-[#9A3412]"
              >
                Stopped waiting in browser. Backend execution and Gemini usage may continue;
                inspect{' '}
                <Link to="/executions" className="underline font-semibold text-[#7C2D12]">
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
                  className="rounded-xl border border-[#FED7AA] bg-[#FFEDD5]/75 p-4 text-xs text-[#9A3412]"
                >
                  Connection interrupted before team completion arrived. Check{' '}
                  <Link to="/executions" className="underline font-semibold text-[#7C2D12]">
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
                disabled={runMutation.isPending}
                onClick={handleSendToWorkflow}
                leftIcon={<Workflow className="h-4 w-4" />}
              >
                Use in Workflow
              </Button>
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
                    isPartial ? 'border-[#FED7AA]' : undefined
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
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <CopyButton value={res.finalAnswer} label="Copy Output" />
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

                  <CardContent className="space-y-5">
                    {res.error ? (
                      <div
                        role="alert"
                        className="flex items-start gap-2.5 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3.5 text-xs text-[#9F1239]"
                      >
                        <AlertTriangle
                          className="h-4 w-4 text-[#E11D48] shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <div>
                          <div className="font-mono text-[11px] font-semibold text-[#BE123C]">
                            {res.error.code}
                          </div>
                          <p className="mt-0.5">{res.error.message}</p>
                        </div>
                      </div>
                    ) : null}

                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                      <SafeFormattedText
                        text={res.finalAnswer}
                        validReferences={validSourceRefSet}
                        onCitationClick={handleCitationClick}
                      />
                    </div>

                    {/* Metrics & Budget Usage */}
                    <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="text-[11px] text-[#64748B]">Agents Executed</div>
                        <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                          {res.agentsExecuted} / {latestRun.submittedTeam.agents.length}
                        </div>
                        <div className="text-[10px] text-[#64748B]">
                          {completedAgentCount} completed · {failedAgentCount} stopped
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <span>Aggregate Steps</span>
                          <InfoHelp topicId="agentMaxSteps" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                          {res.totalStepsExecuted} / {MAX_TEAM_AGGREGATE_ITERATIONS}
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden">
                          <div
                            className="h-full bg-[#635BDB]"
                            style={{ width: `${stepBudgetPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <span>Total Tool Calls</span>
                          <InfoHelp topicId="toolCallBudget" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                          {res.totalToolCalls} / {MAX_TEAM_AGGREGATE_TOOL_CALLS}
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden">
                          <div
                            className="h-full bg-[#0284C7]"
                            style={{ width: `${toolBudgetPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <span>Time vs Budget</span>
                          <InfoHelp topicId="agentDeadline" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                          {formatDuration(res.durationMs)}
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden">
                          <div
                            className="h-full bg-[#059669]"
                            style={{ width: `${timeBudgetPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="text-[11px] text-[#64748B]">AI Model</div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#334155] truncate">
                          {lastModel ?? '—'}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <span>Cited Sources</span>
                          <InfoHelp topicId="sharedCitations" />
                        </div>
                        <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                          {res.sourceReferences.length}
                        </div>
                        <div className="text-[10px] text-[#64748B] truncate">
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
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#635BDB] hover:text-[#5145CD] cursor-pointer"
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
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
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
                        <div key={member.agentId} className="space-y-3">
                          {idx > 0 ? (
                            <div
                              aria-hidden="true"
                              className="flex items-center gap-2 pl-6 text-[11px] text-[#64748B]"
                            >
                              <span className="h-4 w-[2px] bg-[#C7D2FE]" />
                              <span>Sequential handoff to Step #{idx + 1}</span>
                            </div>
                          ) : null}
                          <Card variant="elevated">
                          <CardContent className="p-4 space-y-3">
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded-md bg-[#F0F2F8] border border-[#E2E8F0] px-2 py-0.5 font-mono text-[11px] text-[#475569]">
                                    Step #{idx + 1}
                                  </span>
                                  <span className="text-sm font-semibold text-[#1E293B]">
                                    {member.name}
                                  </span>
                                  <span className="text-xs text-[#64748B]">({member.role})</span>
                                  <StatusIndicator status={mStatus.tone} label={mStatus.label} />
                                </div>
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#64748B]">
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
                              <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-xs text-[#9F1239]">
                                <span className="font-mono text-[11px] font-semibold text-[#BE123C] mr-2">
                                  {member.error.code}
                                </span>
                                {member.error.message}
                              </div>
                            ) : null}

                            {hm ? (
                              <div className="rounded-xl border border-[#DDD6FE] bg-[#EDE9FE]/45 px-3 py-2 text-xs">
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
                                  <span className="inline-flex items-center gap-2 font-medium text-[#5145CD]">
                                    <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    <span>
                                      Information Passed From Previous Agents:{' '}
                                      <code className="font-mono text-[#1E293B]">
                                        {hm.includedAgentIds.join(', ')}
                                      </code>
                                    </span>
                                  </span>
                                  <span className="inline-flex items-center gap-2">
                                    <span className="font-mono text-[11px] text-[#64748B]">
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
                                  <div className="mt-2 pt-2 border-t border-[#DDD6FE] space-y-1.5 text-[11px] text-[#334155]">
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
                                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
                                        <span className="inline-flex items-center gap-1">
                                          <span>Per-agent capped:</span>
                                          <InfoHelp topicId="individualAggregateTruncation" />
                                          <code className="font-mono text-[#334155]">
                                            {String(Boolean(hm.entryTruncated))}
                                          </code>
                                        </span>
                                        <span>·</span>
                                        <span>
                                          Aggregate capped:{' '}
                                          <code className="font-mono text-[#334155]">
                                            {String(Boolean(hm.aggregateTruncated))}
                                          </code>
                                        </span>
                                      </div>
                                  </div>
                                ) : null}
                              </div>
                            ) : null}

                            {isOpen ? (
                              <div className="space-y-4 pt-2 border-t border-[#E2E8F0]">
                                {member.answer ? (
                                  <div className="space-y-1.5">
                                    <div className="flex items-center justify-between">
                                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                                        Agent Output
                                      </span>
                                      <CopyButton value={member.answer} label="Copy" />
                                    </div>
                                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                                      <SafeFormattedText
                                        text={member.answer}
                                        validReferences={validSourceRefSet}
                                        onCitationClick={handleCitationClick}
                                      />
                                    </div>
                                  </div>
                                ) : null}

                                <div className="space-y-2">
                                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                                    Tool Execution Trace ({member.trace.length})
                                  </div>
                                  <AgentTraceViewer trace={member.trace} />
                                </div>
                              </div>
                            ) : null}
                          </CardContent>
                        </Card>
                        </div>
                      );
                    })}

                    {/* Explicit Unexecuted Agents */}
                    {unexecutedAgents.map((skipped, sIdx) => (
                      <Card
                        key={skipped.id}
                        className="border-dashed border-[#CBD5E1] bg-[#F8FAFC] opacity-85"
                      >
                        <CardContent className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[11px] text-[#64748B]">
                                Step #{res.agentResults.length + sIdx + 1}
                              </span>
                              <span className="font-semibold text-[#334155]">
                                {skipped.name}
                              </span>
                              <span className="text-[#64748B]">({skipped.role})</span>
                            </div>
                            <p className="text-[11px] text-[#64748B]">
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
