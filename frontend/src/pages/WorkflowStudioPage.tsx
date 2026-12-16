import {
  addEdge,
  type Connection,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  GitBranch,
  History,
  ListChecks,
  Play,
  PlayCircle,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Workflow,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { isApiError } from '../api';
import { FriendlyErrorCard } from '../components/shared/FriendlyErrorCard';
import {
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CopyButton,
  InfoHelp,
  Input,
  JsonViewer,
  Modal,
  PageHeader,
  Select,
  StatusIndicator,
  Textarea,
} from '../components/ui';
import { WorkflowCanvas } from '../components/workflows/WorkflowCanvas';
import {
  WorkflowExecutionModal,
  WorkflowSyncResultPanel,
} from '../components/workflows/WorkflowExecutionPanel';
import { WorkflowNodeInspector } from '../components/workflows/WorkflowNodeInspector';
import { WorkflowRunsTab } from '../components/workflows/WorkflowRunsTab';
import { WorkflowTemplatesTab } from '../components/workflows/WorkflowTemplatesTab';
import { useTools } from '../hooks/useAgents';
import { useOptionalAuth } from '../context/AuthContext';
import { useKnowledgeBases } from '../hooks/useKnowledgeBases';
import {
  useRunWorkflowSync,
  useSubmitWorkflowRun,
  useValidateWorkflow,
} from '../hooks/useWorkflows';
import { describeFriendlyBackendError, formatTimestamp } from '../lib/executionUtils';
import type { WorkflowDemoPreset } from '../lib/workflowDemos';
import { saveWorkflowSessionSnapshot } from '../lib/workflowSessionStore';
import {
  analyzeNodeDeletionImpact,
  backendWorkflowToFlow,
  computeStrictPredecessorsClient,
  createDefaultNodeConfig,
  deleteSavedWorkflowPresetFromStorage,
  type EditorFlowEdge,
  type EditorFlowNode,
  flowToBackendWorkflow,
  generateUniqueEdgeId,
  generateUniqueNodeId,
  loadSavedWorkflowsFromStorage,
  MAX_WORKFLOW_DESCRIPTION_LENGTH,
  MAX_WORKFLOW_EDGES,
  MAX_WORKFLOW_NAME_LENGTH,
  MAX_WORKFLOW_NODES,
  parseImportedWorkflowJson,
  renameSavedWorkflowPresetInStorage,
  type SavedWorkflowPreset,
  saveWorkflowPresetToStorage,
  serializeWorkflowExecutionKey,
  validateWorkflowClient,
  WORKFLOW_NODE_TYPE_META,
  type WorkflowMetaDraft,
} from '../lib/workflowUtils';
import type {
  ToolSchema,
  WorkflowDefinitionSchema,
  WorkflowNodeType,
  WorkflowRunResponse,
  WorkflowTemplateSchema,
  WorkflowValidateResponse,
} from '../types/api';

type StudioTab = 'builder' | 'templates' | 'runs';

function createInitialWorkflow(): WorkflowDefinitionSchema {
  return {
    name: 'Summarize Text Workflow',
    description: 'Accepts input text, summarizes it cleanly, and returns the final result.',
    entryNode: 'start',
    nodes: [
      {
        id: 'start',
        type: 'input',
        label: 'Start Input',
        position: { x: 80, y: 180 },
        config: {
          requiredFields: ['text'],
          description: 'Provide source text to summarize.',
        },
      },
      {
        id: 'summarize_1',
        type: 'tool',
        label: 'Summarize Text',
        position: { x: 380, y: 180 },
        config: {
          toolName: 'summarize_text',
          arguments: {
            text: '{{input.text}}',
            length: 'medium',
            tone: 'concise',
            format: 'bullets',
          },
        },
        retry: { maxRetries: 1 },
      },
      {
        id: 'finish',
        type: 'output',
        label: 'Final Result',
        position: { x: 680, y: 180 },
        config: {
          outputs: {
            summary: '{{nodes.summarize_1.output.summary}}',
            model: '{{nodes.summarize_1.output.model}}',
          },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'summarize_1' },
      { id: 'e2', source: 'summarize_1', target: 'finish' },
    ],
  };
}

function getPaletteIcon(type: WorkflowNodeType) {
  switch (type) {
    case 'input':
      return PlayCircle;
    case 'tool':
      return Wrench;
    case 'agent':
      return Bot;
    case 'agent_team':
      return Users;
    case 'condition':
      return GitBranch;
    case 'output':
      return CheckCircle2;
  }
}

export function WorkflowStudioPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const activeTab: StudioTab =
    rawTab === 'templates' || rawTab === 'runs' ? rawTab : 'builder';

  const setActiveTab = (tab: StudioTab) => {
    setSearchParams(tab === 'builder' ? {} : { tab }, { replace: true });
  };

  const toolsQuery = useTools();
  const kbQuery = useKnowledgeBases();
  const validateMutation = useValidateWorkflow();
  const syncRunMutation = useRunWorkflowSync();
  const asyncSubmitMutation = useSubmitWorkflowRun();

  const registeredTools = useMemo(() => toolsQuery.data?.tools ?? [], [toolsQuery.data?.tools]);
  const toolsByName = useMemo(() => {
    const map = new Map<string, ToolSchema>();
    for (const t of registeredTools) map.set(t.name, t);
    return map;
  }, [registeredTools]);

  // Core Builder State
  const initialFlow = useMemo(() => backendWorkflowToFlow(createInitialWorkflow()), []);
  const [meta, setMeta] = useState<WorkflowMetaDraft>(initialFlow.meta);
  const [nodes, setNodes] = useState<EditorFlowNode[]>(initialFlow.nodes);
  const [edges, setEdges] = useState<EditorFlowEdge[]>(initialFlow.edges);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialFlow.nodes[0]?.id ?? null,
  );
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [showAccessibleList, setShowAccessibleList] = useState(false);

  // Validation State
  const [showClientIssues, setShowClientIssues] = useState(false);
  const [lastBackendValidation, setLastBackendValidation] = useState<{
    key: string;
    result: WorkflowValidateResponse;
  } | null>(null);
  const [showRawValidationErr, setShowRawValidationErr] = useState(false);

  // Local Presets & Modals
  const auth = useOptionalAuth();
  const authUserId = auth?.user?.id;
  const [savedWorkflows, setSavedWorkflows] = useState<SavedWorkflowPreset[]>(() =>
    loadSavedWorkflowsFromStorage(authUserId),
  );
  useEffect(() => {
    setSavedWorkflows(loadSavedWorkflowsFromStorage(authUserId));
  }, [authUserId]);
  const [showSavedDrawer, setShowSavedDrawer] = useState(false);
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [studioNotice, setStudioNotice] = useState<{
    tone: 'info' | 'warning' | 'success';
    text: string;
  } | null>(null);

  // Execution State
  const [runModalOpen, setRunModalOpen] = useState(false);
  const syncAbortRef = useRef<AbortController | null>(null);
  const [syncSnapshot, setSyncSnapshot] = useState<{
    definition: WorkflowDefinitionSchema;
    inputs: Record<string, unknown>;
    result: WorkflowRunResponse | null;
  } | null>(null);
  const [stoppedByClient, setStoppedByClient] = useState(false);

  useEffect(() => {
    return () => {
      syncAbortRef.current?.abort();
    };
  }, []);

  // Derived Canonical Backend Definition & Validation
  const canonicalDefinition = useMemo(
    () => flowToBackendWorkflow(meta, nodes, edges),
    [meta, nodes, edges],
  );
  const currentExecutionKey = useMemo(
    () => serializeWorkflowExecutionKey(canonicalDefinition),
    [canonicalDefinition],
  );
  const isValidationCurrent =
    lastBackendValidation !== null && lastBackendValidation.key === currentExecutionKey;
  const isValidationOutdated =
    lastBackendValidation !== null && lastBackendValidation.key !== currentExecutionKey;

  const clientValidation = useMemo(
    () => validateWorkflowClient(canonicalDefinition, toolsByName),
    [canonicalDefinition, toolsByName],
  );

  const strictPredecessorsMap = useMemo(
    () => computeStrictPredecessorsClient(canonicalDefinition),
    [canonicalDefinition],
  );

  // Annotate nodes with client validation issues if checked or requested
  const displayNodes = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        data: {
          ...node.data,
          validationErrors: showClientIssues
            ? clientValidation.nodeErrors[node.id] ?? []
            : [],
        },
      })),
    [clientValidation.nodeErrors, nodes, showClientIssues],
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  );

  const kbOptions = useMemo(
    () =>
      kbQuery.knowledgeBases.map((kb) => ({
        value: kb.id,
        label: `${kb.name} (${kb.documentCount} docs, ${kb.chunkCount} segments)`,
      })),
    [kbQuery.knowledgeBases],
  );

  const loadDefinitionIntoCanvas = useCallback(
    (
      def: WorkflowDefinitionSchema,
      notice?: { tone: 'info' | 'warning' | 'success'; text: string },
    ) => {
      const flow = backendWorkflowToFlow(def);
      setMeta(flow.meta);
      setNodes(flow.nodes);
      setEdges(flow.edges);
      setSelectedNodeId(flow.nodes[0]?.id ?? null);
      setSelectedEdgeId(null);
      setLastBackendValidation(null);
      validateMutation.reset();
      setShowClientIssues(false);
      setStudioNotice(notice ?? null);
      setActiveTab('builder');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Canvas Handlers
  const onNodesChange: OnNodesChange<EditorFlowNode> = useCallback((changes) => {
    setNodes((nds) => changes.applyTo(nds));
  }, []);

  const onEdgesChange: OnEdgesChange<EditorFlowEdge> = useCallback((changes) => {
    setEdges((eds) => changes.applyTo(eds));
  }, []);

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      if (connection.source === connection.target) return;

      setEdges((eds) => {
        if (eds.length >= MAX_WORKFLOW_EDGES) return eds;
        const sourceNode = nodes.find((n) => n.id === connection.source);
        const targetNode = nodes.find((n) => n.id === connection.target);
        if (!sourceNode || !targetNode || targetNode.data.nodeType === 'input') {
          return eds;
        }
        if (sourceNode.data.nodeType === 'output') {
          return eds;
        }

        const branch: 'true' | 'false' | undefined =
          sourceNode.data.nodeType === 'condition'
            ? connection.sourceHandle === 'false'
              ? 'false'
              : 'true'
            : undefined;

        // Enforce single outgoing edge per slot cleanly
        const filtered = eds.filter((e) => {
          if (e.source !== connection.source) return true;
          if (sourceNode.data.nodeType === 'condition') {
            return e.data?.condition !== branch;
          }
          return false;
        });

        const nextEdge: EditorFlowEdge = {
          id: generateUniqueEdgeId(filtered.map((e) => e.id)),
          source: connection.source,
          target: connection.target,
          sourceHandle: branch ?? 'next',
          targetHandle: 'in',
          type: 'smoothstep',
          ...(branch ? { label: branch === 'true' ? 'True' : 'False' } : {}),
          data: branch ? { condition: branch } : {},
        };

        return addEdge(nextEdge, filtered);
      });
    },
    [nodes],
  );

  const handleSetConnection = (
    sourceId: string,
    targetId: string,
    condition?: 'true' | 'false',
  ) => {
    setEdges((eds) => {
      const filtered = eds.filter((e) => {
        if (e.source !== sourceId) return true;
        if (condition) return e.data?.condition !== condition;
        return false;
      });
      if (!targetId) return filtered;

      const nextEdge: EditorFlowEdge = {
        id: generateUniqueEdgeId(filtered.map((e) => e.id)),
        source: sourceId,
        target: targetId,
        sourceHandle: condition ?? 'next',
        targetHandle: 'in',
        type: 'smoothstep',
        ...(condition ? { label: condition === 'true' ? 'True' : 'False' } : {}),
        data: condition ? { condition } : {},
      };
      return [...filtered, nextEdge];
    });
  };

  const handleAddStep = (type: WorkflowNodeType) => {
    if (nodes.length >= MAX_WORKFLOW_NODES) return;
    if (type === 'input' && nodes.some((n) => n.data.nodeType === 'input')) {
      setStudioNotice({
        tone: 'warning',
        text: 'Workflows support exactly one Start Input step.',
      });
      return;
    }

    const newId = generateUniqueNodeId(
      type,
      nodes.map((n) => n.id),
    );
    const metaInfo = WORKFLOW_NODE_TYPE_META[type];
    const lastNode = nodes[nodes.length - 1];
    const newPos = lastNode
      ? { x: Math.round(lastNode.position.x + 280), y: Math.round(lastNode.position.y) }
      : { x: 100, y: 160 };

    const newNode: EditorFlowNode = {
      id: newId,
      type: 'workflowNode',
      position: newPos,
      data: {
        nodeId: newId,
        nodeType: type,
        label: metaInfo.label,
        config: createDefaultNodeConfig(type, registeredTools),
        ...(metaInfo.supportsRetry ? { retry: { maxRetries: 1 } } : {}),
      },
    };

    setNodes((prev) => [...prev, newNode]);
    if (type === 'input') {
      setMeta((prev) => ({ ...prev, entryNode: newId }));
    }
    setSelectedNodeId(newId);
    setSelectedEdgeId(null);
  };

  const handleUpdateNode = (
    nodeId: string,
    patch: {
      label?: string;
      config?: Record<string, unknown>;
      retry?: { maxRetries: number } | undefined;
    },
  ) => {
    setNodes((prev) =>
      prev.map((node) => {
        if (node.id !== nodeId) return node;
        return {
          ...node,
          data: {
            ...node.data,
            ...(patch.label !== undefined ? { label: patch.label } : {}),
            ...(patch.config !== undefined ? { config: patch.config } : {}),
            ...('retry' in patch ? { retry: patch.retry } : {}),
          },
        };
      }),
    );
  };

  const handleRenameNodeId = (oldId: string, newId: string): string | null => {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(newId)) {
      return 'Use 1–64 letters, numbers, "_" or "-".';
    }
    if (nodes.some((n) => n.id === newId && n.id !== oldId)) {
      return `Step ID "${newId}" already exists.`;
    }
    setNodes((prev) =>
      prev.map((n) =>
        n.id === oldId
          ? { ...n, id: newId, data: { ...n.data, nodeId: newId } }
          : n,
      ),
    );
    setEdges((prev) =>
      prev.map((e) => ({
        ...e,
        source: e.source === oldId ? newId : e.source,
        target: e.target === oldId ? newId : e.target,
      })),
    );
    setMeta((prev) =>
      prev.entryNode === oldId ? { ...prev, entryNode: newId } : prev,
    );
    setSelectedNodeId(newId);
    return null;
  };

  const handleRequestDeleteNode = (nodeId: string) => {
    const impact = analyzeNodeDeletionImpact(canonicalDefinition, nodeId);
    if (impact.edgeCount > 0 || impact.references.length > 0) {
      setDeleteTargetId(nodeId);
    } else {
      executeDeleteNode(nodeId);
    }
  };

  const executeDeleteNode = (nodeId: string) => {
    setNodes((prev) => prev.filter((n) => n.id !== nodeId));
    setEdges((prev) => prev.filter((e) => e.source !== nodeId && e.target !== nodeId));
    if (meta.entryNode === nodeId) {
      const remainingInput = nodes.find(
        (n) => n.id !== nodeId && n.data.nodeType === 'input',
      );
      setMeta((prev) => ({ ...prev, entryNode: remainingInput?.id ?? '' }));
    }
    if (selectedNodeId === nodeId) {
      setSelectedNodeId(null);
    }
    setDeleteTargetId(null);
  };

  const handleValidateWorkflow = async (): Promise<boolean> => {
    setShowClientIssues(true);
    setShowRawValidationErr(false);
    if (!clientValidation.valid) {
      setLastBackendValidation(null);
      return false;
    }

    const key = serializeWorkflowExecutionKey(canonicalDefinition);
    try {
      const res = await validateMutation.mutateAsync(canonicalDefinition);
      setLastBackendValidation({ key, result: res });
      return res.valid;
    } catch {
      setLastBackendValidation(null);
      return false;
    }
  };

  const handleOpenRunModal = async () => {
    setShowClientIssues(true);
    if (!clientValidation.valid) {
      return;
    }
    // Validate the exact workflow definition on backend before executing
    if (!isValidationCurrent) {
      const ok = await handleValidateWorkflow();
      if (!ok) return;
    }
    syncRunMutation.reset();
    asyncSubmitMutation.reset();
    setRunModalOpen(true);
  };

  const handleRunBackground = async (inputs: Record<string, unknown>) => {
    if (asyncSubmitMutation.isPending || syncRunMutation.isPending) return;
    try {
      const submittedDef = structuredClone(canonicalDefinition);
      const res = await asyncSubmitMutation.mutateAsync({
        workflow: submittedDef,
        inputs,
      });
      saveWorkflowSessionSnapshot(res.runId, submittedDef, inputs);
      setRunModalOpen(false);
      navigate(`/workflows/runs/${res.runId}`);
    } catch {
      // Error surfaced cleanly in modal via asyncSubmitMutation.error
    }
  };

  const handleRunSync = async (inputs: Record<string, unknown>) => {
    if (asyncSubmitMutation.isPending || syncRunMutation.isPending) return;
    syncAbortRef.current?.abort();
    const controller = new AbortController();
    syncAbortRef.current = controller;

    const submittedDef = structuredClone(canonicalDefinition);
    setStoppedByClient(false);
    setSyncSnapshot({
      definition: submittedDef,
      inputs,
      result: null,
    });
    setRunModalOpen(false);

    try {
      const result = await syncRunMutation.mutateAsync({
        payload: { workflow: submittedDef, inputs },
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setSyncSnapshot({
          definition: submittedDef,
          inputs,
          result,
        });
      }
    } catch (err) {
      if (isApiError(err) && err.isAborted) return;
    }
  };

  const handleSaveLocally = () => {
    const res = saveWorkflowPresetToStorage({
      definition: canonicalDefinition,
      userId: authUserId,
    });
    setSavedWorkflows(res.items);
    if (res.saved) {
      setStudioNotice({
        tone: 'success',
        text: `Saved "${canonicalDefinition.name || 'Workflow'}" to this browser's local storage.`,
      });
    } else {
      setStudioNotice({
        tone: 'warning',
        text: 'Browser local storage quota prevented saving this workflow.',
      });
    }
  };

  const handleLoadSaved = (preset: SavedWorkflowPreset) => {
    const copy = structuredClone(preset.definition);
    const kbMissing =
      Boolean(copy.knowledgeBaseId) &&
      !kbQuery.isPending &&
      !kbQuery.knowledgeBaseMap.has(copy.knowledgeBaseId!);

    if (kbMissing) {
      delete copy.knowledgeBaseId;
    }

    loadDefinitionIntoCanvas(copy, {
      tone: kbMissing ? 'warning' : 'info',
      text: kbMissing
        ? `Loaded "${copy.name}". Note: its previously linked knowledge base no longer exists — select a valid knowledge base if required.`
        : `Loaded "${copy.name}" from this device.`,
    });
    setShowSavedDrawer(false);
  };

  const handleImportJson = () => {
    const parsed = parseImportedWorkflowJson(importJsonText);
    if (!parsed.valid || !parsed.definition) {
      setImportError(parsed.error ?? 'Invalid workflow JSON.');
      return;
    }
    const kbMissing =
      Boolean(parsed.definition.knowledgeBaseId) &&
      !kbQuery.isPending &&
      !kbQuery.knowledgeBaseMap.has(parsed.definition.knowledgeBaseId!);

    const cleanDef = structuredClone(parsed.definition);
    if (kbMissing) delete cleanDef.knowledgeBaseId;

    setImportError(null);
    setImportJsonText('');
    setImportModalOpen(false);
    loadDefinitionIntoCanvas(cleanDef, {
      tone: kbMissing ? 'warning' : 'info',
      text: kbMissing
        ? `Imported "${cleanDef.name}". Its referenced KB UUID was not found — select a Knowledge Base before validating or running.`
        : `Imported "${cleanDef.name}". Click Validate Workflow before running.`,
    });
  };

  const handleUseBackendTemplate = (tpl: WorkflowTemplateSchema) => {
    loadDefinitionIntoCanvas(tpl.definition, {
      tone: tpl.requiresKnowledgeBase ? 'warning' : 'info',
      text: tpl.requiresKnowledgeBase
        ? `Loaded "${tpl.title}". Select a Knowledge Base in the header before validating or running.`
        : `Loaded "${tpl.title}". Click Validate Workflow or Run Workflow to continue.`,
    });
  };

  const handleUseDemoWorkflow = (demo: WorkflowDemoPreset) => {
    loadDefinitionIntoCanvas(demo.definition, {
      tone: demo.requiresKnowledgeBase ? 'warning' : 'info',
      text: demo.requiresKnowledgeBase
        ? `Loaded example "${demo.title}". Select a Knowledge Base before validating or running both branches.`
        : `Loaded example "${demo.title}". Click Run Workflow to try the pre-filled synthetic inputs.`,
    });
  };

  const deleteImpact = useMemo(
    () =>
      deleteTargetId
        ? analyzeNodeDeletionImpact(canonicalDefinition, deleteTargetId)
        : null,
    [canonicalDefinition, deleteTargetId],
  );

  const exportDocumentJson = useMemo(
    () =>
      JSON.stringify(
        {
          version: 1,
          exportedAt: new Date().toISOString(),
          definition: canonicalDefinition,
        },
        null,
        2,
      ),
    [canonicalDefinition],
  );

  const hasClientErrors =
    clientValidation.definitionErrors.length > 0 ||
    Object.keys(clientValidation.nodeErrors).length > 0 ||
    Object.keys(clientValidation.edgeErrors).length > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workflow Studio"
        description="Build deterministic AI workflows visually, connect steps with typed references, validate before execution, and monitor persistent background runs."
      />

      {/* URL-Synced Primary Workspace Tabs */}
      <div
        role="tablist"
        aria-label="Workflow Studio sections"
        className="flex items-center gap-1 border-b border-[rgba(148,163,184,0.16)] overflow-x-auto"
      >
        {(
          [
            { id: 'builder', label: 'Workflow Builder', icon: Workflow },
            { id: 'templates', label: 'Workflow Templates', icon: Sparkles },
            { id: 'runs', label: 'Workflow Runs', icon: History },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-2 whitespace-nowrap px-4 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[#818cf8] text-[#f8fafc]'
                  : 'border-transparent text-[#94a3b8] hover:text-[#e2e8f0]'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: WORKFLOW BUILDER */}
      {activeTab === 'builder' ? (
        <div className="space-y-5">
          {studioNotice ? (
            <div
              role="status"
              className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs ${
                studioNotice.tone === 'warning'
                  ? 'border-[rgba(245,158,11,0.34)] bg-[rgba(245,158,11,0.08)] text-[#fde68a]'
                  : studioNotice.tone === 'success'
                    ? 'border-[rgba(16,185,129,0.3)] bg-[rgba(16,185,129,0.08)] text-[#d1fae5]'
                    : 'border-[rgba(129,140,248,0.3)] bg-[rgba(129,140,248,0.08)] text-[#e0e7ff]'
              }`}
            >
              <span>{studioNotice.text}</span>
              <button
                type="button"
                onClick={() => setStudioNotice(null)}
                className="underline text-[11px] shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          ) : null}

          {/* Header Controls & Workflow Metadata */}
          <Card variant="elevated">
            <CardHeader>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle>Workflow Definition</CardTitle>
                  <span className="rounded border border-[rgba(148,163,184,0.2)] bg-[#0b1120] px-2 py-0.5 font-mono text-[11px] text-[#cbd5e1]">
                    {nodes.length} / {MAX_WORKFLOW_NODES} steps · {edges.length} / {MAX_WORKFLOW_EDGES} links
                  </span>
                  {isValidationCurrent ? (
                    <StatusIndicator status="completed" label="Validated" showDot={false} />
                  ) : isValidationOutdated ? (
                    <StatusIndicator status="warning" label="Validation Outdated" showDot={false} />
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowSavedDrawer((p) => !p)}
                >
                  Saved on Device ({savedWorkflows.length})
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
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setResetConfirmOpen(true)}
                  leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                >
                  Reset
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={validateMutation.isPending}
                  onClick={() => {
                    void handleValidateWorkflow();
                  }}
                >
                  Validate Workflow
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={validateMutation.isPending}
                  onClick={() => {
                    void handleOpenRunModal();
                  }}
                  leftIcon={<Play className="h-3.5 w-3.5" />}
                >
                  Run Workflow
                </Button>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {/* Saved on This Device Drawer */}
              {showSavedDrawer ? (
                <div className="rounded-lg border border-[rgba(148,163,184,0.2)] bg-[#0b1120] p-4 space-y-3">
                  <div>
                    <h4 className="text-xs font-semibold text-[#f8fafc]">
                      Workflows Saved on This Device
                    </h4>
                    <p className="text-[11px] text-[#94a3b8]">
                      Stored locally in browser storage (not synced across devices; backend stores
                      execution runs rather than editable drafts).
                    </p>
                  </div>

                  {savedWorkflows.length === 0 ? (
                    <p className="text-xs text-[#64748b]">No local workflow presets saved yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {savedWorkflows.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-md border border-[rgba(148,163,184,0.16)] bg-[#0f172a] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            {renamingPresetId === item.id ? (
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  className="h-7 rounded border border-[rgba(148,163,184,0.25)] bg-[#0b1120] px-2 text-xs text-[#f8fafc]"
                                />
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="primary"
                                  onClick={() => {
                                    const res = renameSavedWorkflowPresetInStorage(
                                      item.id,
                                      renameDraft,
                                      authUserId,
                                    );
                                    setSavedWorkflows(res.items);
                                    setRenamingPresetId(null);
                                  }}
                                >
                                  Save Name
                                </Button>
                              </div>
                            ) : (
                              <>
                                <div className="font-semibold text-[#f8fafc] truncate">
                                  {item.definition.name}
                                </div>
                                <div className="text-[11px] text-[#94a3b8]">
                                  {item.definition.nodes.length} steps · Saved{' '}
                                  {formatTimestamp(item.savedAt)}
                                </div>
                              </>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => handleLoadSaved(item)}
                            >
                              Load
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setRenamingPresetId(item.id);
                                setRenameDraft(item.definition.name);
                              }}
                            >
                              Rename
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              aria-label={`Delete saved workflow ${item.definition.name}`}
                              onClick={() =>
                                setSavedWorkflows(
                                  deleteSavedWorkflowPresetFromStorage(item.id, authUserId),
                                )
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5 text-[#f43f5e]" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              <div className="grid gap-4 md:grid-cols-3">
                <Input
                  label="Workflow Name"
                  maxLength={MAX_WORKFLOW_NAME_LENGTH}
                  value={meta.name}
                  onChange={(e) => setMeta((prev) => ({ ...prev, name: e.target.value }))}
                />

                <Input
                  label="Description (Optional)"
                  maxLength={MAX_WORKFLOW_DESCRIPTION_LENGTH}
                  value={meta.description}
                  placeholder="Briefly explain what this workflow automates."
                  onChange={(e) => setMeta((prev) => ({ ...prev, description: e.target.value }))}
                />

                <div className="flex items-end gap-2">
                  <div className="flex-1 min-w-0">
                    <Select
                      label="Knowledge Base Scope (Optional)"
                      helpTopicId="knowledgeBase"
                      placeholder="None — general steps only"
                      value={meta.knowledgeBaseId ?? ''}
                      options={kbOptions}
                      disabled={kbQuery.isError}
                      onChange={(e) =>
                        setMeta((prev) => ({
                          ...prev,
                          knowledgeBaseId: e.target.value || undefined,
                        }))
                      }
                    />
                  </div>
                  <Link
                    to="/knowledge-bases"
                    className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                    title="Manage Knowledge Bases"
                  >
                    <Database className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="sr-only">Manage KBs</span>
                  </Link>
                </div>
              </div>

              {/* Validation Feedback Panel */}
              {showClientIssues && hasClientErrors ? (
                <div
                  role="alert"
                  className="rounded-lg border border-[rgba(244,63,94,0.34)] bg-[rgba(244,63,94,0.08)] p-3.5 text-xs text-[#fecdd3] space-y-2"
                >
                  <div className="font-semibold text-[#ffe4e6]">
                    Workflow validation found issues to fix:
                  </div>
                  <ul className="list-disc pl-5 space-y-1">
                    {clientValidation.definitionErrors.map((err) => (
                      <li key={err}>{err}</li>
                    ))}
                    {Object.entries(clientValidation.nodeErrors).map(([nId, errs]) =>
                      errs.map((err) => (
                        <li key={`${nId}-${err}`}>
                          <button
                            type="button"
                            onClick={() => setSelectedNodeId(nId)}
                            className="underline font-mono text-[#fda4af] hover:text-white mr-1 cursor-pointer"
                          >
                            {nId}
                          </button>
                          : {err}
                        </li>
                      )),
                    )}
                    {Object.entries(clientValidation.edgeErrors).map(([eId, errs]) =>
                      errs.map((err) => (
                        <li key={`${eId}-${err}`}>
                          Connection <code className="font-mono">{eId}</code>: {err}
                        </li>
                      )),
                    )}
                  </ul>
                </div>
              ) : null}

              {validateMutation.isError ? (
                <div className="space-y-2">
                  <FriendlyErrorCard
                    error={validateMutation.error}
                    resourceLabel="Workflow validation"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRawValidationErr((p) => !p)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
                  >
                    {showRawValidationErr ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {showRawValidationErr
                        ? 'Hide Raw Backend Validation Error'
                        : 'Show Raw Backend Validation Error'}
                    </span>
                  </button>
                  {showRawValidationErr ? (
                    <JsonViewer
                      data={{
                        code: isApiError(validateMutation.error)
                          ? validateMutation.error.code
                          : 'ERROR',
                        message: validateMutation.error.message,
                        status: isApiError(validateMutation.error)
                          ? validateMutation.error.status
                          : null,
                        info: describeFriendlyBackendError(
                          validateMutation.error,
                          'Workflow validation',
                        ),
                      }}
                      title="Raw Validation Error"
                    />
                  ) : null}
                </div>
              ) : null}

              {lastBackendValidation ? (
                <div
                  className={`rounded-lg border px-4 py-3 text-xs space-y-1 ${
                    isValidationOutdated
                      ? 'border-[rgba(245,158,11,0.34)] bg-[rgba(245,158,11,0.08)] text-[#fde68a]'
                      : 'border-[rgba(16,185,129,0.32)] bg-[rgba(16,185,129,0.08)] text-[#d1fae5]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                    <span>
                      {isValidationOutdated
                        ? 'Previous validation is outdated — workflow steps or connections changed (re-validate before running).'
                        : `Backend validated: ${lastBackendValidation.result.nodeCount} steps, ${lastBackendValidation.result.edgeCount} links · Entry "${lastBackendValidation.result.entryNode}"`}
                    </span>
                    <span className="font-mono text-[11px] opacity-85">
                      Order: {lastBackendValidation.result.reachableNodes.join(' -> ')}
                    </span>
                  </div>
                  {lastBackendValidation.result.warnings.map((w) => (
                    <p key={w} className="text-[11px] text-[#fcd34d]">
                      Warning: {w}
                    </p>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Main Visual Editor Workspace: Palette | Canvas | Inspector */}
          <div className="grid gap-4 grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)_360px] items-start">
            {/* Left: Workflow Step Palette & Accessible Step List */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-[#94a3b8]">
                  <span>Add Workflow Step</span>
                  <InfoHelp topicId="workflowNodes" />
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid gap-2 grid-cols-2 lg:grid-cols-1">
                  {(Object.keys(WORKFLOW_NODE_TYPE_META) as WorkflowNodeType[]).map((type) => {
                    const metaInfo = WORKFLOW_NODE_TYPE_META[type];
                    const Icon = getPaletteIcon(type);
                    const disabled =
                      nodes.length >= MAX_WORKFLOW_NODES ||
                      (type === 'input' && nodes.some((n) => n.data.nodeType === 'input'));
                    return (
                      <button
                        key={type}
                        type="button"
                        disabled={disabled}
                        onClick={() => handleAddStep(type)}
                        className="flex items-start gap-2.5 rounded-lg border border-[rgba(148,163,184,0.18)] bg-[#0b1120] p-2.5 text-left hover:border-[#818cf8] transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <Icon
                          className="h-4 w-4 shrink-0 mt-0.5"
                          style={{ color: metaInfo.accentColor }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#f8fafc] flex items-center gap-1">
                            <span>{metaInfo.label}</span>
                            <Plus className="h-3 w-3 text-[#64748b]" />
                          </div>
                          <div className="text-[10px] text-[#94a3b8] leading-snug">
                            {metaInfo.description}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Accessible Step Outline (Always usable on keyboard & mobile) */}
                <div className="pt-2 border-t border-[rgba(148,163,184,0.14)] space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#94a3b8]">
                    <span>Workflow Steps ({nodes.length})</span>
                    <button
                      type="button"
                      onClick={() => setShowAccessibleList((p) => !p)}
                      className="inline-flex items-center gap-1 text-[#818cf8] lg:hidden cursor-pointer"
                    >
                      <ListChecks className="h-3.5 w-3.5" />
                      <span>{showAccessibleList ? 'Canvas' : 'List View'}</span>
                    </button>
                  </div>

                  <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
                    {nodes.map((node) => {
                      const active = node.id === selectedNodeId;
                      const errCount = showClientIssues
                        ? (clientValidation.nodeErrors[node.id]?.length ?? 0)
                        : 0;
                      return (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => {
                            setSelectedNodeId(node.id);
                            setSelectedEdgeId(null);
                          }}
                          className={`w-full flex items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                            active
                              ? 'bg-[rgba(129,140,248,0.18)] border border-[rgba(129,140,248,0.45)] text-[#f8fafc]'
                              : 'bg-[#0b1120] border border-[rgba(148,163,184,0.14)] text-[#cbd5e1] hover:border-[rgba(148,163,184,0.35)]'
                          }`}
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-medium">{node.data.label}</span>{' '}
                            <span className="font-mono text-[10px] text-[#64748b]">
                              ({node.id})
                            </span>
                          </div>
                          {errCount > 0 ? (
                            <span className="shrink-0 rounded-full bg-[#f43f5e]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#fda4af]">
                              {errCount}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Center: Interactive Visual Graph (or Accessible Connection List on small screens) */}
            <div className="space-y-3 min-w-0">
              {showAccessibleList ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-xs uppercase tracking-wider text-[#94a3b8]">
                      Accessible Step &amp; Connection List
                    </CardTitle>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowAccessibleList(false)}
                    >
                      Back to Graph
                    </Button>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs">
                    {edges.map((edge) => (
                      <div
                        key={edge.id}
                        className="flex items-center justify-between gap-2 rounded border border-[rgba(148,163,184,0.18)] bg-[#0b1120] px-3 py-2"
                      >
                        <div className="font-mono text-[11px] text-[#e2e8f0]">
                          {edge.source}{' '}
                          {edge.data?.condition ? `--[${edge.data.condition}]-->` : '-->'}{' '}
                          {edge.target}
                        </div>
                        <button
                          type="button"
                          onClick={() => setEdges((eds) => eds.filter((e) => e.id !== edge.id))}
                          className="text-[#fda4af] hover:text-white text-[11px] cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              ) : (
                <WorkflowCanvas
                  nodes={displayNodes}
                  edges={edges}
                  selectedNodeId={selectedNodeId}
                  selectedEdgeId={selectedEdgeId}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  onSelectNode={setSelectedNodeId}
                  onSelectEdge={setSelectedEdgeId}
                  onRemoveEdge={(edgeId) => {
                    setEdges((eds) => eds.filter((e) => e.id !== edgeId));
                    setSelectedEdgeId(null);
                  }}
                />
              )}
            </div>

            {/* Right: Selected Step Inspector */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-[#94a3b8]">
                  <span>Step Settings</span>
                  <InfoHelp topicId="workflowConnections" />
                </CardTitle>
              </CardHeader>
              <CardContent className="max-h-[600px] overflow-y-auto">
                <WorkflowNodeInspector
                  key={selectedNode?.id ?? 'none'}
                  selectedNode={selectedNode}
                  allNodes={nodes}
                  edges={edges}
                  predecessorIds={
                    selectedNode
                      ? strictPredecessorsMap.get(selectedNode.id) ?? new Set()
                      : new Set()
                  }
                  workflowKnowledgeBaseId={meta.knowledgeBaseId}
                  tools={registeredTools}
                  nodeValidationErrors={
                    selectedNode && showClientIssues
                      ? clientValidation.nodeErrors[selectedNode.id] ?? []
                      : []
                  }
                  onUpdateNode={handleUpdateNode}
                  onRenameNodeId={handleRenameNodeId}
                  onSetConnection={handleSetConnection}
                  onDeleteNode={handleRequestDeleteNode}
                />
              </CardContent>
            </Card>
          </div>

          {/* Synchronous Workflow Execution Result */}
          {syncSnapshot ? (
            <WorkflowSyncResultPanel
              submittedDefinition={syncSnapshot.definition}
              submittedInputs={syncSnapshot.inputs}
              isPending={syncRunMutation.isPending}
              error={syncRunMutation.error}
              stoppedByClient={stoppedByClient}
              result={syncSnapshot.result}
              knowledgeBaseMap={kbQuery.knowledgeBaseMap}
              onStopWaiting={() => {
                syncAbortRef.current?.abort();
                setStoppedByClient(true);
              }}
            />
          ) : null}
        </div>
      ) : null}

      {/* TAB 2: WORKFLOW TEMPLATES */}
      {activeTab === 'templates' ? (
        <WorkflowTemplatesTab
          onUseBackendTemplate={handleUseBackendTemplate}
          onUseDemoWorkflow={handleUseDemoWorkflow}
        />
      ) : null}

      {/* TAB 3: WORKFLOW RUNS */}
      {activeTab === 'runs' ? <WorkflowRunsTab /> : null}

      {/* MODALS */}
      <WorkflowExecutionModal
        open={runModalOpen}
        definition={canonicalDefinition}
        knowledgeBaseMap={kbQuery.knowledgeBaseMap}
        isSubmittingSync={syncRunMutation.isPending}
        isSubmittingAsync={asyncSubmitMutation.isPending}
        syncError={syncRunMutation.error}
        asyncError={asyncSubmitMutation.error}
        onClose={() => setRunModalOpen(false)}
        onRunSync={(inputs) => {
          void handleRunSync(inputs);
        }}
        onRunBackground={(inputs) => {
          void handleRunBackground(inputs);
        }}
      />

      {/* Node Deletion Warning Modal */}
      <Modal
        open={Boolean(deleteTargetId)}
        onClose={() => setDeleteTargetId(null)}
        title={`Delete Step "${deleteTargetId}"?`}
        description="Deleting this step will affect connected links or downstream references."
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={() => setDeleteTargetId(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                if (deleteTargetId) executeDeleteNode(deleteTargetId);
              }}
            >
              Confirm Delete Step
            </Button>
          </>
        }
      >
        {deleteImpact ? (
          <div className="space-y-3 text-xs text-[#cbd5e1]">
            <p>
              Removing <code className="font-mono text-[#f8fafc]">{deleteTargetId}</code> will also
              remove <strong>{deleteImpact.edgeCount}</strong> connected{' '}
              {deleteImpact.edgeCount === 1 ? 'connection' : 'connections'}.
            </p>
            {deleteImpact.references.length > 0 ? (
              <div className="rounded-md border border-[rgba(245,158,11,0.34)] bg-[rgba(245,158,11,0.08)] p-3 text-[#fde68a] space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>Downstream steps still reference this step&apos;s output:</span>
                </div>
                <ul className="list-disc pl-5 font-mono text-[11px] space-y-0.5">
                  {deleteImpact.references.map((r, i) => (
                    <li key={`${r.nodeId}-${r.path}-${i}`}>
                      {r.nodeId}: &#123;&#123;{r.path}&#125;&#125;
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] opacity-90">
                  References are left untouched so you can review or update affected steps explicitly.
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* Reset Canvas Confirmation Modal */}
      <Modal
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        title="Reset Workflow Canvas?"
        description="Unsaved edits on the current canvas will be replaced with the starter workflow."
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={() => setResetConfirmOpen(false)}>
              Keep Editing
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                setResetConfirmOpen(false);
                loadDefinitionIntoCanvas(createInitialWorkflow(), {
                  tone: 'info',
                  text: 'Reset canvas to the default starter workflow.',
                });
              }}
            >
              Reset Canvas
            </Button>
          </>
        }
      >
        <p className="text-xs text-[#94a3b8]">
          Saved device presets and historical background runs are not affected.
        </p>
      </Modal>

      {/* Import Workflow JSON Modal */}
      <Modal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="Import Workflow JSON"
        description="Paste a canonical WorkflowDefinitionSchema JSON or exported AgentFlow local workflow file. Imported workflows are never executed automatically."
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={() => setImportModalOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={handleImportJson}>
              Import Into Builder
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Textarea
            label="Workflow JSON"
            monospace
            rows={9}
            value={importJsonText}
            error={importError ?? undefined}
            placeholder='{ "name": "...", "entryNode": "start", "nodes": [...], "edges": [...] }'
            onChange={(e) => {
              setImportJsonText(e.target.value);
              setImportError(null);
            }}
          />
        </div>
      </Modal>

      {/* Export Workflow JSON Modal */}
      <Modal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        title="Export Workflow JSON"
        description="Copy the canonical backend definition JSON (accepted directly by /api/workflows/validate and /api/workflows/runs) or full portable local export."
        footer={
          <Button type="button" variant="secondary" size="sm" onClick={() => setExportModalOpen(false)}>
            Close
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#e2e8f0]">
                <span>Backend WorkflowDefinition JSON</span>
                <InfoHelp topicId="jsonImportExport" />
              </span>
              <CopyButton
                value={JSON.stringify(canonicalDefinition, null, 2)}
                label="Copy Backend JSON"
              />
            </div>
            <JsonViewer data={canonicalDefinition} title="Canonical WorkflowDefinitionSchema" />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#e2e8f0]">
                Portable Local Backup JSON (v1)
              </span>
              <CopyButton value={exportDocumentJson} label="Copy Local Format" />
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default WorkflowStudioPage;
