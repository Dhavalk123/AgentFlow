import {
  DEFAULT_MAX_AGENT_STEPS,
  MAX_AGENT_STEPS_LIMIT,
  MAX_AGENT_TASK_LENGTH,
  MAX_TEAM_TASK_LENGTH,
} from './agentUtils';
import { getActiveStorageUserId } from './userStorageScope';
import type {
  AgentTeamDefinitionSchema,
  WorkflowDefinitionSchema,
} from '../types/api';

const TRANSFER_STORAGE_PREFIX = 'agentflow.workflowTransfer.v1.';
const DRAFT_STORAGE_PREFIX = 'agentflow.workflowDraft.v1.';
const AGENT_TRANSFER_STORAGE_PREFIX = 'agentflow.agentDemoTransfer.v1.';
const TRANSFER_TTL_MS = 15 * 60 * 1000;
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TRANSFER_BYTES = 64 * 1024;
const MAX_DRAFT_BYTES = 128 * 1024;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface PendingWorkflowTransfer {
  definition: WorkflowDefinitionSchema;
  sourceLabel: string;
  userId: string;
  createdAtMs: number;
}

interface StoredWorkflowDraft {
  definition: WorkflowDefinitionSchema;
  userId: string;
  updatedAtMs: number;
}

function resolveTransferScope(explicitUserId?: string | null): string {
  const candidate = explicitUserId ?? getActiveStorageUserId();
  return candidate && candidate.trim() ? candidate.trim() : 'anonymous';
}

function getStorageKey(userId?: string | null): string {
  return `${TRANSFER_STORAGE_PREFIX}${resolveTransferScope(userId)}`;
}

function getDraftStorageKey(userId?: string | null): string {
  return `${DRAFT_STORAGE_PREFIX}${resolveTransferScope(userId)}`;
}

function sanitizeWorkflowDefinitionForDraft(
  definition: WorkflowDefinitionSchema,
): WorkflowDefinitionSchema {
  return {
    name: typeof definition.name === 'string' ? definition.name : 'Untitled Workflow',
    ...(typeof definition.description === 'string' && definition.description.length > 0
      ? { description: definition.description }
      : {}),
    entryNode: typeof definition.entryNode === 'string' ? definition.entryNode : 'start',
    ...(typeof definition.knowledgeBaseId === 'string' &&
    UUID_RE.test(definition.knowledgeBaseId.trim())
      ? { knowledgeBaseId: definition.knowledgeBaseId.trim() }
      : {}),
    nodes: Array.isArray(definition.nodes)
      ? definition.nodes.map((node) => ({
          id: node.id,
          type: node.type,
          ...(typeof node.label === 'string' ? { label: node.label } : {}),
          ...(node.position &&
          typeof node.position.x === 'number' &&
          typeof node.position.y === 'number'
            ? { position: { x: node.position.x, y: node.position.y } }
            : {}),
          config:
            node.config && typeof node.config === 'object'
              ? structuredClone(node.config)
              : {},
          ...(node.retry && typeof node.retry.maxRetries === 'number'
            ? { retry: { maxRetries: node.retry.maxRetries } }
            : {}),
        }))
      : [],
    edges: Array.isArray(definition.edges)
      ? definition.edges.map((edge) => ({
          ...(typeof edge.id === 'string' && edge.id.trim() ? { id: edge.id.trim() } : {}),
          source: edge.source,
          target: edge.target,
          ...(edge.condition === 'true' || edge.condition === 'false'
            ? { condition: edge.condition }
            : {}),
        }))
      : [],
  };
}

export function buildWorkflowFromSingleAgent(params: {
  task: string;
  maxSteps: number;
  knowledgeBaseId?: string;
  kbName?: string;
}): WorkflowDefinitionSchema {
  const trimmedTask = params.task.trim().slice(0, MAX_AGENT_TASK_LENGTH);
  const clampedSteps = Math.max(
    1,
    Math.min(MAX_AGENT_STEPS_LIMIT, Math.trunc(params.maxSteps) || DEFAULT_MAX_AGENT_STEPS),
  );
  const safeKb =
    params.knowledgeBaseId && UUID_RE.test(params.knowledgeBaseId.trim())
      ? params.knowledgeBaseId.trim()
      : undefined;

  const hasTask = Boolean(trimmedTask);

  return {
    name: params.kbName
      ? `Agent Workflow (${params.kbName.slice(0, 48)})`
      : 'Single Agent Workflow',
    description:
      'Starter workflow transferred from Single Agent configuration. Review nodes and validate before running.',
    entryNode: 'start',
    ...(safeKb ? { knowledgeBaseId: safeKb } : {}),
    nodes: [
      {
        id: 'start',
        type: 'input',
        label: 'Start Input',
        position: { x: 60, y: 180 },
        config: hasTask
          ? {
              requiredFields: [],
              description:
                'Optional workflow inputs. Task instruction is pre-configured directly on the AI Agent step.',
            }
          : {
              requiredFields: ['task'],
              description: 'Enter the task instruction to send to the AI Agent step.',
            },
      },
      {
        id: 'agent_1',
        type: 'agent',
        label: 'AI Agent',
        position: { x: 350, y: 180 },
        config: {
          task: hasTask ? trimmedTask : '{{input.task}}',
          maxSteps: clampedSteps,
        },
        retry: { maxRetries: 0 },
      },
      {
        id: 'finish',
        type: 'output',
        label: 'Final Result',
        position: { x: 650, y: 180 },
        config: {
          outputs: {
            answer: '{{nodes.agent_1.output.answer}}',
            status: '{{nodes.agent_1.output.status}}',
            model: '{{nodes.agent_1.output.model}}',
            sources: '{{nodes.agent_1.output.sources}}',
            sourceReferences: '{{nodes.agent_1.output.sourceReferences}}',
          },
        },
      },
    ],
    edges: [
      { id: 'e-start-agent_1', source: 'start', target: 'agent_1' },
      { id: 'e-agent_1-finish', source: 'agent_1', target: 'finish' },
    ],
  };
}

export function buildWorkflowFromAgentTeam(params: {
  task: string;
  team: AgentTeamDefinitionSchema;
}): WorkflowDefinitionSchema {
  const trimmedTask = params.task.trim().slice(0, MAX_TEAM_TASK_LENGTH);
  const safeKb =
    params.team.knowledgeBaseId && UUID_RE.test(params.team.knowledgeBaseId.trim())
      ? params.team.knowledgeBaseId.trim()
      : undefined;

  // Backend forbids `knowledgeBaseId` inside `agent_team` node `team` config; lift to workflow root.
  const sanitizedTeam: AgentTeamDefinitionSchema = {
    name: params.team.name.trim() || 'Transferred Agent Team',
    ...(params.team.description?.trim()
      ? { description: params.team.description.trim() }
      : {}),
    agents: params.team.agents.map((a) => ({
      id: a.id.trim(),
      name: a.name.trim(),
      role: a.role.trim(),
      instructions: a.instructions.trim(),
      allowedTools: [...a.allowedTools],
      ...(typeof a.maxSteps === 'number' ? { maxSteps: a.maxSteps } : {}),
    })),
  };

  const hasTask = Boolean(trimmedTask);
  const workflowTitle = `${sanitizedTeam.name.slice(0, 80)} Workflow`;

  return {
    name: workflowTitle,
    description:
      sanitizedTeam.description ??
      'Starter multi-agent workflow transferred from Agents & Teams. Validate before running.',
    entryNode: 'start',
    ...(safeKb ? { knowledgeBaseId: safeKb } : {}),
    nodes: [
      {
        id: 'start',
        type: 'input',
        label: 'Start Input',
        position: { x: 60, y: 180 },
        config: hasTask
          ? {
              requiredFields: [],
              description:
                'Optional workflow inputs. Team task instruction is pre-configured on the Multi-Agent Team step.',
            }
          : {
              requiredFields: ['task'],
              description: 'Enter the task instruction for the sequential agent team.',
            },
      },
      {
        id: 'team_1',
        type: 'agent_team',
        label: 'Multi-Agent Team',
        position: { x: 360, y: 180 },
        config: {
          task: hasTask ? trimmedTask : '{{input.task}}',
          team: sanitizedTeam,
        },
        retry: { maxRetries: 0 },
      },
      {
        id: 'finish',
        type: 'output',
        label: 'Final Result',
        position: { x: 670, y: 180 },
        config: {
          outputs: {
            answer: '{{nodes.team_1.output.finalAnswer}}',
            status: '{{nodes.team_1.output.status}}',
            sources: '{{nodes.team_1.output.sources}}',
            sourceReferences: '{{nodes.team_1.output.sourceReferences}}',
          },
        },
      },
    ],
    edges: [
      { id: 'e-start-team_1', source: 'start', target: 'team_1' },
      { id: 'e-team_1-finish', source: 'team_1', target: 'finish' },
    ],
  };
}

export function savePendingWorkflowTransfer(
  definition: WorkflowDefinitionSchema,
  sourceLabel: string,
  userId?: string | null,
): boolean {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return false;
  }
  const scope = resolveTransferScope(userId);
  const payload: PendingWorkflowTransfer = {
    definition,
    sourceLabel,
    userId: scope,
    createdAtMs: Date.now(),
  };
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length > MAX_TRANSFER_BYTES) {
      return false;
    }
    window.sessionStorage.setItem(getStorageKey(scope), serialized);
    return true;
  } catch {
    return false;
  }
}

export function consumePendingWorkflowTransfer(
  userId?: string | null,
): PendingWorkflowTransfer | null {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return null;
  }
  const scope = resolveTransferScope(userId);
  const key = getStorageKey(scope);
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    window.sessionStorage.removeItem(key);
    const parsed = JSON.parse(raw) as Partial<PendingWorkflowTransfer>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.userId !== scope ||
      !parsed.definition ||
      typeof parsed.createdAtMs !== 'number' ||
      Date.now() - parsed.createdAtMs > TRANSFER_TTL_MS
    ) {
      return null;
    }
    return parsed as PendingWorkflowTransfer;
  } catch {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // ignore storage cleanup errors
    }
    return null;
  }
}

export function clearWorkflowTransfers(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return;
  }
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (
        k &&
        (k.startsWith(TRANSFER_STORAGE_PREFIX) || k.startsWith(AGENT_TRANSFER_STORAGE_PREFIX))
      ) {
        keys.push(k);
      }
    }
    keys.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // ignore storage restrictions
  }
}

export interface PendingAgentDemoTransfer {
  kind: 'single-agent' | 'agent-team';
  task: string;
  maxSteps?: number;
  team?: AgentTeamDefinitionSchema;
  sourceLabel: string;
  userId: string;
  createdAtMs: number;
}

export function savePendingAgentDemoTransfer(
  payload: Omit<PendingAgentDemoTransfer, 'userId' | 'createdAtMs'>,
  userId?: string | null,
): boolean {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return false;
  }
  const scope = resolveTransferScope(userId);
  const full: PendingAgentDemoTransfer = {
    ...payload,
    userId: scope,
    createdAtMs: Date.now(),
  };
  try {
    const serialized = JSON.stringify(full);
    if (serialized.length > MAX_TRANSFER_BYTES) {
      return false;
    }
    window.sessionStorage.setItem(`${AGENT_TRANSFER_STORAGE_PREFIX}${scope}`, serialized);
    return true;
  } catch {
    return false;
  }
}

export function consumePendingAgentDemoTransfer(
  expectedKind: 'single-agent' | 'agent-team',
  userId?: string | null,
): PendingAgentDemoTransfer | null {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return null;
  }
  const scope = resolveTransferScope(userId);
  const key = `${AGENT_TRANSFER_STORAGE_PREFIX}${scope}`;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingAgentDemoTransfer>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.userId !== scope ||
      parsed.kind !== expectedKind ||
      typeof parsed.createdAtMs !== 'number' ||
      Date.now() - parsed.createdAtMs > TRANSFER_TTL_MS
    ) {
      if (parsed?.userId !== scope || (parsed?.createdAtMs && Date.now() - parsed.createdAtMs > TRANSFER_TTL_MS)) {
        window.sessionStorage.removeItem(key);
      }
      return null;
    }
    window.sessionStorage.removeItem(key);
    return parsed as PendingAgentDemoTransfer;
  } catch {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // ignore storage cleanup errors
    }
    return null;
  }
}

export function saveWorkflowDraft(
  definition: WorkflowDefinitionSchema,
  userId?: string | null,
): boolean {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return false;
  }
  const scope = resolveTransferScope(userId);
  const payload: StoredWorkflowDraft = {
    definition: sanitizeWorkflowDefinitionForDraft(definition),
    userId: scope,
    updatedAtMs: Date.now(),
  };
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length > MAX_DRAFT_BYTES) {
      return false;
    }
    window.sessionStorage.setItem(getDraftStorageKey(scope), serialized);
    return true;
  } catch {
    return false;
  }
}

export function loadWorkflowDraft(
  userId?: string | null,
): WorkflowDefinitionSchema | null {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return null;
  }
  const scope = resolveTransferScope(userId);
  const key = getDraftStorageKey(scope);
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredWorkflowDraft>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.userId !== scope ||
      typeof parsed.updatedAtMs !== 'number' ||
      Date.now() - parsed.updatedAtMs > DRAFT_TTL_MS ||
      !parsed.definition ||
      typeof parsed.definition.name !== 'string' ||
      typeof parsed.definition.entryNode !== 'string' ||
      !Array.isArray(parsed.definition.nodes) ||
      !Array.isArray(parsed.definition.edges)
    ) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    return sanitizeWorkflowDefinitionForDraft(parsed.definition);
  } catch {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // ignore storage cleanup errors
    }
    return null;
  }
}

export function clearWorkflowDraft(userId?: string | null): void {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return;
  }
  try {
    window.sessionStorage.removeItem(getDraftStorageKey(userId));
  } catch {
    // ignore storage cleanup errors
  }
}

export function clearWorkflowDrafts(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return;
  }
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(DRAFT_STORAGE_PREFIX)) {
        keys.push(k);
      }
    }
    keys.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // ignore storage cleanup errors
  }
}

export function clearWorkflowDraftsExcept(userId: string): void {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return;
  }
  const activeKey = getDraftStorageKey(userId);
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(DRAFT_STORAGE_PREFIX) && k !== activeKey) {
        keys.push(k);
      }
    }
    keys.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // ignore storage cleanup errors
  }
}
