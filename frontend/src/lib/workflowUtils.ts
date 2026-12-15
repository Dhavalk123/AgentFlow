import type { Edge, Node } from '@xyflow/react';
import {
  DEFAULT_TEAM_AGENT_STEPS,
  validateTeamDraftClient,
  ZERO_UUID_SENTINEL,
} from './agentUtils';
import { resolveUserScopedStorageKey } from './userStorageScope';
import type {
  AgentTeamDefinitionSchema,
  ConditionOperator,
  ToolSchema,
  WorkflowDefinitionSchema,
  WorkflowEdgeSchema,
  WorkflowNodeSchema,
  WorkflowNodeType,
} from '../types/api';

// Verified backend workflow engine constants (models.py / validator.py)
export const MAX_WORKFLOW_NAME_LENGTH = 120;
export const MAX_WORKFLOW_DESCRIPTION_LENGTH = 1_000;
export const MAX_WORKFLOW_NODES = 20;
export const MAX_WORKFLOW_EDGES = 40;
export const MAX_EXECUTED_NODES = 20;
export const DEFAULT_NODE_RETRIES = 0;
export const MAX_NODE_RETRIES = 2;
export const DEFAULT_WORKFLOW_DURATION_SECONDS = 180;
export const MAX_WORKFLOW_DURATION_SECONDS = 180;
export const MAX_WORKFLOW_INPUT_KEYS = 50;
export const MAX_WORKFLOW_INPUT_CHARS = 20_000;
export const MAX_WORKFLOW_PRESETS = 20;
export const SAVED_WORKFLOWS_STORAGE_KEY = 'agentflow.savedWorkflows.v1';

const NODE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SEGMENT_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UNSAFE_SEGMENTS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__class__',
  '__dict__',
  '__globals__',
  '__builtins__',
]);

export interface WorkflowNodeTypeMeta {
  type: WorkflowNodeType;
  label: string;
  shortLabel: string;
  description: string;
  accentColor: string;
  badgeClass: string;
  supportsRetry: boolean;
}

export const WORKFLOW_NODE_TYPE_META: Record<WorkflowNodeType, WorkflowNodeTypeMeta> = {
  input: {
    type: 'input',
    label: 'Start Input',
    shortLabel: 'Input',
    description: 'Entry step declaring required workflow inputs.',
    accentColor: '#38bdf8',
    badgeClass: 'border-[rgba(56,189,248,0.35)] bg-[rgba(56,189,248,0.12)] text-[#7dd3fc]',
    supportsRetry: false,
  },
  tool: {
    type: 'tool',
    label: 'AI Tool',
    shortLabel: 'Tool',
    description: 'Runs a registered backend capability with mapped arguments.',
    accentColor: '#818cf8',
    badgeClass: 'border-[rgba(129,140,248,0.35)] bg-[rgba(129,140,248,0.14)] text-[#c7d2fe]',
    supportsRetry: true,
  },
  agent: {
    type: 'agent',
    label: 'AI Agent',
    shortLabel: 'Agent',
    description: 'Autonomous single agent executing tools step by step.',
    accentColor: '#f59e0b',
    badgeClass: 'border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.12)] text-[#fcd34d]',
    supportsRetry: true,
  },
  agent_team: {
    type: 'agent_team',
    label: 'Multi-Agent Team',
    shortLabel: 'Team',
    description: 'Sequential team of specialized collaborating AI agents.',
    accentColor: '#ec4899',
    badgeClass: 'border-[rgba(236,72,153,0.35)] bg-[rgba(236,72,153,0.12)] text-[#f9a8d4]',
    supportsRetry: true,
  },
  condition: {
    type: 'condition',
    label: 'Decision',
    shortLabel: 'Condition',
    description: 'Deterministic True / False branch evaluator.',
    accentColor: '#a78bfa',
    badgeClass: 'border-[rgba(167,139,250,0.35)] bg-[rgba(167,139,250,0.12)] text-[#ddd6fe]',
    supportsRetry: false,
  },
  output: {
    type: 'output',
    label: 'Final Result',
    shortLabel: 'Output',
    description: 'Terminal step assembling the workflow output fields.',
    accentColor: '#10b981',
    badgeClass: 'border-[rgba(16,185,129,0.35)] bg-[rgba(16,185,129,0.12)] text-[#6ee7b7]',
    supportsRetry: false,
  },
};

export interface ConditionOperatorMeta {
  operator: ConditionOperator;
  label: string;
  description: string;
  requiresRight: boolean;
  numericOnly?: boolean;
}

export const CONDITION_OPERATORS_META: ConditionOperatorMeta[] = [
  {
    operator: 'equals',
    label: 'Equals',
    description: 'Matches exact string, boolean, number, or JSON value.',
    requiresRight: true,
  },
  {
    operator: 'not_equals',
    label: 'Does Not Equal',
    description: 'True when values do not match.',
    requiresRight: true,
  },
  {
    operator: 'greater_than',
    label: 'Greater Than (>)',
    description: 'Requires finite numbers on both sides.',
    requiresRight: true,
    numericOnly: true,
  },
  {
    operator: 'greater_than_or_equal',
    label: 'At Least (≥)',
    description: 'Requires finite numbers on both sides.',
    requiresRight: true,
    numericOnly: true,
  },
  {
    operator: 'less_than',
    label: 'Less Than (<)',
    description: 'Requires finite numbers on both sides.',
    requiresRight: true,
    numericOnly: true,
  },
  {
    operator: 'less_than_or_equal',
    label: 'At Most (≤)',
    description: 'Requires finite numbers on both sides.',
    requiresRight: true,
    numericOnly: true,
  },
  {
    operator: 'contains',
    label: 'Contains',
    description: 'Checks substring in text, item in array, or key in object.',
    requiresRight: true,
  },
  {
    operator: 'exists',
    label: 'Has a Value',
    description: 'True when field exists and is non-empty.',
    requiresRight: false,
  },
];

export interface WorkflowFlowNodeData extends Record<string, unknown> {
  nodeId: string;
  nodeType: WorkflowNodeType;
  label: string;
  config: Record<string, unknown>;
  retry?: { maxRetries: number };
  validationErrors?: string[];
  runtimeStatus?: 'running' | 'completed' | 'failed' | 'timed_out' | 'cancelled' | 'unexecuted';
  selectedBranch?: 'true' | 'false' | null;
}

export interface WorkflowFlowEdgeData extends Record<string, unknown> {
  condition?: 'true' | 'false';
}

export type EditorFlowNode = Node<WorkflowFlowNodeData, 'workflowNode'>;
export type EditorFlowEdge = Edge<WorkflowFlowEdgeData>;

export interface WorkflowMetaDraft {
  name: string;
  description: string;
  entryNode: string;
  knowledgeBaseId?: string;
}

export interface ParsedWorkflowReference {
  raw: string;
  path: string;
  root: 'input' | 'nodes';
  nodeId: string | null;
  segments: string[];
}

export function extractReferencesFromValue(value: unknown): {
  refs: ParsedWorkflowReference[];
  errors: string[];
} {
  const refs: ParsedWorkflowReference[] = [];
  const errors: string[] = [];

  const scanString = (text: string) => {
    const tokenRe = /\{\{(.*?)\}\}/gs;
    let pos = 0;
    let match: RegExpExecArray | null;
    while ((match = tokenRe.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      const prefix = text.slice(pos, start);
      if (prefix.includes('{{') || prefix.includes('}}')) {
        errors.push(`Malformed workflow reference braces near "${prefix.slice(0, 40)}".`);
      }
      const inner = (match[1] ?? '').trim();
      if (!inner) {
        errors.push('Workflow reference "{{}}" cannot be empty.');
      } else if (inner.includes('{{') || inner.includes('}}') || /\s/.test(inner)) {
        errors.push(`Invalid workflow reference syntax "{{${inner}}}".`);
      } else {
        const parts = inner.split('.');
        let invalidSeg = false;
        for (const seg of parts) {
          if (!seg || !SEGMENT_RE.test(seg) || UNSAFE_SEGMENTS.has(seg)) {
            errors.push(`Invalid reference segment "${seg}" in "{{${inner}}}".`);
            invalidSeg = true;
            break;
          }
        }
        if (!invalidSeg) {
          const root = parts[0];
          if (root === 'input') {
            if (parts.length < 2) {
              errors.push(`Input reference "{{${inner}}}" must specify a field path.`);
            } else {
              refs.push({
                raw: match[0],
                path: inner,
                root: 'input',
                nodeId: null,
                segments: parts.slice(1),
              });
            }
          } else if (root === 'nodes') {
            if (parts.length < 3 || parts[2] !== 'output') {
              errors.push(
                `Node reference "{{${inner}}}" must follow "{{nodes.<nodeId>.output...}}" format.`,
              );
            } else {
              refs.push({
                raw: match[0],
                path: inner,
                root: 'nodes',
                nodeId: parts[1],
                segments: parts.slice(3),
              });
            }
          } else {
            errors.push(
              `Unsupported reference root "${root}" in "{{${inner}}}". Use "input" or "nodes".`,
            );
          }
        }
      }
      pos = end;
    }
    const tail = text.slice(pos);
    if (tail.includes('{{') || tail.includes('}}')) {
      errors.push(`Malformed workflow reference braces near "${tail.slice(0, 40)}".`);
    }
  };

  const visit = (val: unknown) => {
    if (typeof val === 'string') {
      scanString(val);
    } else if (Array.isArray(val)) {
      val.forEach(visit);
    } else if (typeof val === 'object' && val !== null) {
      Object.values(val).forEach(visit);
    }
  };

  visit(value);
  return { refs, errors };
}

export function computeStrictPredecessorsClient(
  definition: Pick<WorkflowDefinitionSchema, 'entryNode' | 'nodes' | 'edges'>,
): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  const nodeIds = new Set(definition.nodes.map((n) => n.id));
  if (!nodeIds.has(definition.entryNode)) {
    return result;
  }

  const adj = new Map<string, string[]>();
  const preds = new Map<string, string[]>();
  for (const id of nodeIds) {
    adj.set(id, []);
    preds.set(id, []);
  }
  for (const edge of definition.edges) {
    if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
      adj.get(edge.source)!.push(edge.target);
      preds.get(edge.target)!.push(edge.source);
    }
  }

  const visited = new Set<string>();
  const stack = [definition.entryNode];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const nxt of adj.get(curr) ?? []) {
      if (!visited.has(nxt)) stack.push(nxt);
    }
  }

  const inDeg = new Map<string, number>();
  for (const nid of visited) {
    const deg = (preds.get(nid) ?? []).filter((p) => visited.has(p)).length;
    inDeg.set(nid, deg);
  }
  const queue = Array.from(inDeg.entries())
    .filter(([, deg]) => deg === 0)
    .map(([nid]) => nid);
  const topo: string[] = [];
  while (queue.length > 0) {
    const nid = queue.shift()!;
    topo.push(nid);
    for (const nxt of adj.get(nid) ?? []) {
      if (!inDeg.has(nxt)) continue;
      const nextDeg = inDeg.get(nxt)! - 1;
      inDeg.set(nxt, nextDeg);
      if (nextDeg === 0) queue.push(nxt);
    }
  }

  const dominators = new Map<string, Set<string>>();
  for (const nid of topo) {
    if (nid === definition.entryNode) {
      dominators.set(nid, new Set([nid]));
      continue;
    }
    const validPreds = (preds.get(nid) ?? []).filter((p) => dominators.has(p));
    if (validPreds.length === 0) {
      dominators.set(nid, new Set([nid]));
      continue;
    }
    const first = dominators.get(validPreds[0])!;
    const intersection = new Set<string>();
    for (const dom of first) {
      if (validPreds.every((p) => dominators.get(p)!.has(dom))) {
        intersection.add(dom);
      }
    }
    intersection.add(nid);
    dominators.set(nid, intersection);
  }

  for (const [nid, doms] of dominators.entries()) {
    const strict = new Set(doms);
    strict.delete(nid);
    result.set(nid, strict);
  }
  return result;
}

export function createDefaultNodeConfig(
  type: WorkflowNodeType,
  tools: ToolSchema[] = [],
): Record<string, unknown> {
  switch (type) {
    case 'input':
      return {
        requiredFields: ['text'],
        description: 'Provide workflow inputs.',
      };
    case 'tool': {
      const preferred =
        tools.find((t) => !t.requiresKnowledgeBase) ?? tools[0];
      const toolName = preferred?.name ?? 'summarize_text';
      const args: Record<string, unknown> = {};
      if (toolName === 'summarize_text') {
        args.text = '{{input.text}}';
        args.length = 'medium';
        args.tone = 'concise';
        args.format = 'bullets';
      } else if (preferred?.inputSchema?.required && Array.isArray(preferred.inputSchema.required)) {
        for (const req of preferred.inputSchema.required) {
          args[String(req)] = '{{input.text}}';
        }
      }
      return {
        toolName,
        arguments: args,
      };
    }
    case 'agent':
      return {
        task: 'Analyze the supplied input carefully: {{input.text}}',
        maxSteps: 5,
      };
    case 'agent_team':
      return {
        task: 'Collaborate to analyze this request: {{input.text}}',
        team: {
          name: 'Workflow Specialist Team',
          description: 'Two-agent team executing inside workflow step.',
          agents: [
            {
              id: 'analyst',
              name: 'Analyst Agent',
              role: 'Information Analyst',
              instructions: 'Extract key points and facts accurately.',
              allowedTools: [],
              maxSteps: DEFAULT_TEAM_AGENT_STEPS,
            },
            {
              id: 'writer',
              name: 'Summary Writer',
              role: 'Executive Writer',
              instructions: 'Organize the findings into a clear final response.',
              allowedTools: [],
              maxSteps: DEFAULT_TEAM_AGENT_STEPS,
            },
          ],
        },
      };
    case 'condition':
      return {
        left: '{{input.text}}',
        operator: 'exists',
      };
    case 'output':
      return {
        outputs: {
          result: '{{input.text}}',
        },
      };
  }
}

export function generateUniqueNodeId(
  prefix: string,
  existingIds: Iterable<string>,
): string {
  const taken = new Set(existingIds);
  const safeBase = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'step';
  let idx = 1;
  while (taken.has(`${safeBase}_${idx}`)) {
    idx += 1;
  }
  return `${safeBase}_${idx}`;
}

export function generateUniqueEdgeId(existingIds: Iterable<string>): string {
  const taken = new Set(existingIds);
  let idx = 1;
  while (taken.has(`e${idx}`)) {
    idx += 1;
  }
  return `e${idx}`;
}

export function computeDeterministicPositions(
  definition: WorkflowDefinitionSchema,
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const allHavePositions = definition.nodes.every(
    (n) =>
      n.position &&
      typeof n.position.x === 'number' &&
      Number.isFinite(n.position.x) &&
      typeof n.position.y === 'number' &&
      Number.isFinite(n.position.y),
  );
  if (allHavePositions) {
    for (const n of definition.nodes) {
      positions.set(n.id, { x: n.position!.x, y: n.position!.y });
    }
    return positions;
  }

  const adj = new Map<string, WorkflowEdgeSchema[]>();
  for (const n of definition.nodes) adj.set(n.id, []);
  for (const e of definition.edges) {
    adj.get(e.source)?.push(e);
  }

  const level = new Map<string, number>();
  const queue: string[] = [];
  if (definition.entryNode && adj.has(definition.entryNode)) {
    level.set(definition.entryNode, 0);
    queue.push(definition.entryNode);
  }
  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currLevel = level.get(curr) ?? 0;
    for (const edge of adj.get(curr) ?? []) {
      const nextLevel = Math.max(level.get(edge.target) ?? 0, currLevel + 1);
      if (!level.has(edge.target) || nextLevel > level.get(edge.target)!) {
        level.set(edge.target, nextLevel);
        queue.push(edge.target);
      }
    }
  }

  let fallbackLevel = 0;
  for (const n of definition.nodes) {
    if (!level.has(n.id)) {
      level.set(n.id, fallbackLevel++);
    }
  }

  const perColumn = new Map<number, string[]>();
  for (const n of definition.nodes) {
    const col = level.get(n.id) ?? 0;
    const list = perColumn.get(col) ?? [];
    list.push(n.id);
    perColumn.set(col, list);
  }

  for (const [col, ids] of perColumn.entries()) {
    ids.forEach((id, rowIdx) => {
      const existing = definition.nodes.find((n) => n.id === id)?.position;
      if (
        existing &&
        typeof existing.x === 'number' &&
        Number.isFinite(existing.x) &&
        typeof existing.y === 'number' &&
        Number.isFinite(existing.y)
      ) {
        positions.set(id, { x: existing.x, y: existing.y });
      } else {
        positions.set(id, {
          x: 80 + col * 290,
          y: 120 + rowIdx * 180,
        });
      }
    });
  }

  return positions;
}

export function stripZeroUuidSentinel(kbId?: string | null): string | undefined {
  const trimmed = (kbId ?? '').trim();
  if (!trimmed || trimmed === ZERO_UUID_SENTINEL) {
    return undefined;
  }
  return trimmed;
}

export function backendWorkflowToFlow(
  definition: WorkflowDefinitionSchema,
): {
  meta: WorkflowMetaDraft;
  nodes: EditorFlowNode[];
  edges: EditorFlowEdge[];
} {
  const safeKb = stripZeroUuidSentinel(definition.knowledgeBaseId);
  const positions = computeDeterministicPositions(definition);

  const nodes: EditorFlowNode[] = definition.nodes.map((node) => {
    const pos = positions.get(node.id) ?? { x: 80, y: 160 };
    const defaultLabel = WORKFLOW_NODE_TYPE_META[node.type]?.label ?? node.type;
    return {
      id: node.id,
      type: 'workflowNode',
      position: { x: pos.x, y: pos.y },
      data: {
        nodeId: node.id,
        nodeType: node.type,
        label: (node.label ?? '').trim() || defaultLabel,
        config: structuredClone(node.config ?? {}),
        ...(node.retry ? { retry: { maxRetries: node.retry.maxRetries } } : {}),
      },
    };
  });

  const edges: EditorFlowEdge[] = definition.edges.map((edge, idx) => ({
    id: edge.id?.trim() || `edge_${edge.source}_${edge.target}_${idx + 1}`,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.condition ?? 'next',
    targetHandle: 'in',
    type: 'smoothstep',
    label: edge.condition ? (edge.condition === 'true' ? 'True' : 'False') : undefined,
    data: edge.condition ? { condition: edge.condition } : {},
  }));

  return {
    meta: {
      name: definition.name ?? '',
      description: definition.description ?? '',
      entryNode: definition.entryNode ?? '',
      ...(safeKb ? { knowledgeBaseId: safeKb } : {}),
    },
    nodes,
    edges,
  };
}

export function flowToBackendWorkflow(
  meta: WorkflowMetaDraft,
  nodes: EditorFlowNode[],
  edges: EditorFlowEdge[],
): WorkflowDefinitionSchema {
  const safeKb = stripZeroUuidSentinel(meta.knowledgeBaseId);
  const inputNode = nodes.find((n) => n.data.nodeType === 'input');
  const resolvedEntry =
    nodes.some((n) => n.id === meta.entryNode)
      ? meta.entryNode
      : inputNode?.id ?? meta.entryNode;

  const backendNodes: WorkflowNodeSchema[] = nodes.map((node) => {
    const supportsRetry = WORKFLOW_NODE_TYPE_META[node.data.nodeType]?.supportsRetry;
    const rawConfig = structuredClone(node.data.config ?? {});

    // Guard against stale team.knowledgeBaseId overrides inside agent_team configs
    if (node.data.nodeType === 'agent_team' && typeof rawConfig.team === 'object' && rawConfig.team !== null) {
      const teamCopy = { ...(rawConfig.team as Record<string, unknown>) };
      if (safeKb) {
        teamCopy.knowledgeBaseId = safeKb;
      } else {
        delete teamCopy.knowledgeBaseId;
      }
      rawConfig.team = teamCopy;
    }

    const mapped: WorkflowNodeSchema = {
      id: node.id.trim(),
      type: node.data.nodeType,
      config: rawConfig,
      position: {
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
      },
    };

    const trimmedLabel = (node.data.label ?? '').trim();
    if (trimmedLabel) {
      mapped.label = trimmedLabel;
    }

    if (supportsRetry && node.data.retry && typeof node.data.retry.maxRetries === 'number') {
      mapped.retry = { maxRetries: node.data.retry.maxRetries };
    }

    return mapped;
  });

  const backendEdges: WorkflowEdgeSchema[] = edges.map((edge) => {
    const branch =
      edge.data?.condition ??
      (edge.sourceHandle === 'true' || edge.sourceHandle === 'false'
        ? edge.sourceHandle
        : undefined);
    return {
      ...(edge.id?.trim() ? { id: edge.id.trim() } : {}),
      source: edge.source,
      target: edge.target,
      ...(branch ? { condition: branch } : {}),
    };
  });

  const trimmedDesc = meta.description.trim();

  return {
    name: meta.name.trim(),
    ...(trimmedDesc ? { description: trimmedDesc } : {}),
    entryNode: resolvedEntry,
    ...(safeKb ? { knowledgeBaseId: safeKb } : {}),
    nodes: backendNodes,
    edges: backendEdges,
  };
}

/**
 * Serializes only execution-relevant fields (explicitly excluding canvas `position`)
 * so moving nodes visually does NOT mark a previously validated workflow as outdated.
 */
export function serializeWorkflowExecutionKey(definition: WorkflowDefinitionSchema): string {
  const canonical = {
    name: definition.name.trim(),
    description: (definition.description ?? '').trim(),
    entryNode: definition.entryNode.trim(),
    knowledgeBaseId: definition.knowledgeBaseId?.trim() || null,
    nodes: definition.nodes.map((n) => ({
      id: n.id.trim(),
      type: n.type,
      label: (n.label ?? '').trim() || null,
      config: n.config,
      retry: n.retry ?? null,
    })),
    edges: definition.edges.map((e) => ({
      id: e.id ?? null,
      source: e.source,
      target: e.target,
      condition: e.condition ?? null,
    })),
  };
  return JSON.stringify(canonical);
}

export interface NodeDeletionImpact {
  edgeCount: number;
  referencingNodeIds: string[];
  references: Array<{ nodeId: string; path: string }>;
}

export function analyzeNodeDeletionImpact(
  definition: WorkflowDefinitionSchema,
  nodeId: string,
): NodeDeletionImpact {
  const edgeCount = definition.edges.filter(
    (e) => e.source === nodeId || e.target === nodeId,
  ).length;
  const refNodeSet = new Set<string>();
  const references: Array<{ nodeId: string; path: string }> = [];

  for (const node of definition.nodes) {
    if (node.id === nodeId) continue;
    const { refs } = extractReferencesFromValue(node.config);
    for (const ref of refs) {
      if (ref.root === 'nodes' && ref.nodeId === nodeId) {
        refNodeSet.add(node.id);
        references.push({ nodeId: node.id, path: ref.path });
      }
    }
  }

  return {
    edgeCount,
    referencingNodeIds: Array.from(refNodeSet),
    references,
  };
}

export interface WorkflowClientValidationResult {
  valid: boolean;
  definitionErrors: string[];
  nodeErrors: Record<string, string[]>;
  edgeErrors: Record<string, string[]>;
  warnings: string[];
}

export function validateWorkflowClient(
  definition: WorkflowDefinitionSchema,
  toolsByName: Map<string, ToolSchema> = new Map(),
): WorkflowClientValidationResult {
  const definitionErrors: string[] = [];
  const nodeErrors: Record<string, string[]> = {};
  const edgeErrors: Record<string, string[]> = {};
  const warnings: string[] = [];

  const addNodeErr = (nodeId: string, msg: string) => {
    if (!nodeErrors[nodeId]) nodeErrors[nodeId] = [];
    if (!nodeErrors[nodeId].includes(msg)) nodeErrors[nodeId].push(msg);
  };
  const addEdgeErr = (edgeId: string, msg: string) => {
    if (!edgeErrors[edgeId]) edgeErrors[edgeId] = [];
    if (!edgeErrors[edgeId].includes(msg)) edgeErrors[edgeId].push(msg);
  };

  const name = definition.name.trim();
  if (!name) {
    definitionErrors.push('Workflow name is required.');
  } else if (name.length > MAX_WORKFLOW_NAME_LENGTH) {
    definitionErrors.push(`Workflow name cannot exceed ${MAX_WORKFLOW_NAME_LENGTH} characters.`);
  }

  if ((definition.description ?? '').trim().length > MAX_WORKFLOW_DESCRIPTION_LENGTH) {
    definitionErrors.push(
      `Workflow description cannot exceed ${MAX_WORKFLOW_DESCRIPTION_LENGTH.toLocaleString()} characters.`,
    );
  }

  const kbId = definition.knowledgeBaseId?.trim();
  if (kbId && !UUID_RE.test(kbId)) {
    definitionErrors.push('Workflow knowledgeBaseId must be a valid UUID.');
  }

  if (definition.nodes.length === 0) {
    definitionErrors.push('Workflow must contain at least one step.');
  } else if (definition.nodes.length > MAX_WORKFLOW_NODES) {
    definitionErrors.push(`Workflow exceeds maximum of ${MAX_WORKFLOW_NODES} steps.`);
  }

  if (definition.edges.length > MAX_WORKFLOW_EDGES) {
    definitionErrors.push(`Workflow exceeds maximum of ${MAX_WORKFLOW_EDGES} connections.`);
  }

  const nodeMap = new Map<string, WorkflowNodeSchema>();
  const seenIds = new Set<string>();
  for (const node of definition.nodes) {
    const id = node.id.trim();
    if (!NODE_ID_RE.test(id)) {
      addNodeErr(node.id, 'Step ID must use 1–64 letters, numbers, "_" or "-".');
    } else if (seenIds.has(id)) {
      addNodeErr(node.id, `Duplicate step ID "${id}" is not allowed.`);
      definitionErrors.push(`Duplicate step ID "${id}" detected.`);
    } else {
      seenIds.add(id);
      nodeMap.set(id, node);
    }

    if (!(node.type in WORKFLOW_NODE_TYPE_META)) {
      addNodeErr(node.id, `Unsupported step type "${node.type}".`);
    }

    if (node.retry) {
      if (!WORKFLOW_NODE_TYPE_META[node.type]?.supportsRetry) {
        addNodeErr(node.id, `Retry policy is not supported on "${node.type}" steps.`);
      } else if (
        !Number.isInteger(node.retry.maxRetries) ||
        node.retry.maxRetries < 0 ||
        node.retry.maxRetries > MAX_NODE_RETRIES
      ) {
        addNodeErr(node.id, `Retries must be between 0 and ${MAX_NODE_RETRIES}.`);
      }
    }
  }

  const inputNodes = definition.nodes.filter((n) => n.type === 'input');
  if (inputNodes.length === 0) {
    definitionErrors.push('Workflow must contain exactly one Start Input step.');
  } else if (inputNodes.length > 1) {
    definitionErrors.push('Workflow cannot contain multiple Start Input steps.');
    inputNodes.slice(1).forEach((n) => addNodeErr(n.id, 'Only one Start Input step is allowed.'));
  }

  if (!definition.entryNode || !nodeMap.has(definition.entryNode)) {
    definitionErrors.push('Workflow must declare an existing Start Input entry step.');
  } else if (nodeMap.get(definition.entryNode)!.type !== 'input') {
    addNodeErr(definition.entryNode, 'Entry step must have type "input".');
  }

  const outputNodes = definition.nodes.filter((n) => n.type === 'output');
  if (outputNodes.length === 0) {
    definitionErrors.push('Workflow must contain at least one Final Result (output) step.');
  }

  // Edges & degree constraints
  const outgoing = new Map<string, WorkflowEdgeSchema[]>();
  for (const n of definition.nodes) outgoing.set(n.id, []);
  const seenEdgeSigs = new Set<string>();

  definition.edges.forEach((edge, idx) => {
    const eid = edge.id ?? `${edge.source}->${edge.target}#${idx}`;
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) {
      addEdgeErr(eid, `Connection references nonexistent step "${edge.source}" or "${edge.target}".`);
      definitionErrors.push(`Connection "${eid}" references missing step.`);
      return;
    }
    if (edge.source === edge.target) {
      addEdgeErr(eid, 'Self-loop connection is not allowed.');
      addNodeErr(edge.source, 'Cannot connect a step to itself.');
    }
    if (edge.target === definition.entryNode) {
      addEdgeErr(eid, 'Start Input step cannot have incoming connections.');
      addNodeErr(edge.target, 'Start Input cannot receive incoming connections.');
    }
    const sig = `${edge.source}::${edge.target}::${edge.condition ?? ''}`;
    if (seenEdgeSigs.has(sig)) {
      addEdgeErr(eid, 'Duplicate connection between the same steps.');
    } else {
      seenEdgeSigs.add(sig);
      outgoing.get(edge.source)!.push(edge);
    }
  });

  for (const node of definition.nodes) {
    const outs = outgoing.get(node.id) ?? [];
    if (node.type === 'output') {
      if (outs.length > 0) {
        addNodeErr(node.id, 'Final Result (output) steps cannot have outgoing connections.');
      }
    } else if (node.type === 'condition') {
      const branches = new Set(outs.map((e) => e.condition));
      if (outs.length !== 2 || !branches.has('true') || !branches.has('false')) {
        addNodeErr(
          node.id,
          'Decision step must have exactly one "True" and one "False" outgoing connection.',
        );
      }
    } else {
      if (outs.length !== 1) {
        addNodeErr(node.id, `${WORKFLOW_NODE_TYPE_META[node.type].label} step must have 1 outgoing connection.`);
      } else if (outs[0].condition) {
        addNodeErr(node.id, 'Only Decision steps can have True/False connection labels.');
      }
    }
  }

  // Cycle detection (3-color DFS)
  const color = new Map<string, number>();
  for (const n of definition.nodes) color.set(n.id, 0);
  const cycleNodes = new Set<string>();
  const dfsCycle = (curr: string) => {
    color.set(curr, 1);
    for (const edge of outgoing.get(curr) ?? []) {
      const nxt = edge.target;
      const c = color.get(nxt) ?? 0;
      if (c === 1) {
        cycleNodes.add(nxt);
        addNodeErr(nxt, 'Cycle detected involving this step (workflows must be acyclic).');
      } else if (c === 0) {
        dfsCycle(nxt);
      }
    }
    color.set(curr, 2);
  };
  for (const n of definition.nodes) {
    if (color.get(n.id) === 0) dfsCycle(n.id);
  }
  if (cycleNodes.size > 0) {
    definitionErrors.push('Workflow contains a loop/cycle. Loops are not supported.');
  }

  // Reachability
  if (definition.entryNode && nodeMap.has(definition.entryNode)) {
    const visited = new Set<string>();
    const q = [definition.entryNode];
    while (q.length > 0) {
      const curr = q.shift()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      for (const edge of outgoing.get(curr) ?? []) {
        if (!visited.has(edge.target)) q.push(edge.target);
      }
    }
    for (const node of definition.nodes) {
      if (!visited.has(node.id)) {
        addNodeErr(node.id, 'Step is unreachable from the Start Input step.');
      }
    }
  }

  // Node configs & strict predecessor references
  const strictPreds =
    cycleNodes.size === 0
      ? computeStrictPredecessorsClient(definition)
      : new Map<string, Set<string>>();

  for (const node of definition.nodes) {
    const cfg = node.config ?? {};

    if (node.type === 'tool') {
      const tName = typeof cfg.toolName === 'string' ? cfg.toolName.trim() : '';
      if (!tName) {
        addNodeErr(node.id, 'Tool node must select a registered tool.');
      } else if (toolsByName.size > 0) {
        const spec = toolsByName.get(tName);
        if (!spec) {
          addNodeErr(node.id, `Tool "${tName}" is not registered on the backend.`);
        } else {
          if (spec.requiresKnowledgeBase && !kbId) {
            addNodeErr(
              node.id,
              `Tool "${tName}" requires selecting a workflow Knowledge Base.`,
            );
          }
          const reqList = Array.isArray(spec.inputSchema?.required)
            ? spec.inputSchema.required.map(String)
            : [];
          const args =
            typeof cfg.arguments === 'object' && cfg.arguments !== null
              ? (cfg.arguments as Record<string, unknown>)
              : {};
          for (const reqArg of reqList) {
            const val = args[reqArg];
            if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
              addNodeErr(node.id, `Missing required tool argument "${reqArg}".`);
            }
          }
        }
      }
    } else if (node.type === 'agent') {
      const task = typeof cfg.task === 'string' ? cfg.task.trim() : '';
      if (!task) {
        addNodeErr(node.id, 'Agent step requires a non-empty task instruction.');
      }
      if (cfg.maxSteps !== undefined) {
        const ms = Number(cfg.maxSteps);
        if (!Number.isInteger(ms) || ms < 1 || ms > 10) {
          addNodeErr(node.id, 'Agent maxSteps must be a whole number from 1 to 10.');
        }
      }
    } else if (node.type === 'agent_team') {
      const task = typeof cfg.task === 'string' ? cfg.task.trim() : '';
      if (!task) {
        addNodeErr(node.id, 'Team step requires a non-empty task instruction.');
      }
      if (typeof cfg.team !== 'object' || cfg.team === null) {
        addNodeErr(node.id, 'Team step must define an embedded agent team.');
      } else {
        const teamDraft = {
          ...(cfg.team as AgentTeamDefinitionSchema),
          ...(kbId ? { knowledgeBaseId: kbId } : { knowledgeBaseId: undefined }),
        };
        const teamCheck = validateTeamDraftClient({
          team: teamDraft,
          task: task || 'placeholder',
          toolsByName,
        });
        if (!teamCheck.validForValidate) {
          const msg =
            teamCheck.teamErrors.name ??
            teamCheck.teamErrors.agents ??
            Object.values(teamCheck.memberErrors)[0]?.id ??
            Object.values(teamCheck.memberErrors)[0]?.name ??
            Object.values(teamCheck.memberErrors)[0]?.instructions ??
            Object.values(teamCheck.memberErrors)[0]?.allowedTools ??
            'Embedded team configuration has validation errors.';
          addNodeErr(node.id, msg);
        }
      }
    } else if (node.type === 'condition') {
      if (!('left' in cfg) || cfg.left === '' || cfg.left === undefined) {
        addNodeErr(node.id, 'Decision step requires a left value or reference.');
      }
      const op = String(cfg.operator ?? '') as ConditionOperator;
      const opMeta = CONDITION_OPERATORS_META.find((m) => m.operator === op);
      if (!opMeta) {
        addNodeErr(node.id, `Unsupported condition operator "${op}".`);
      } else if (opMeta.requiresRight && !('right' in cfg)) {
        addNodeErr(node.id, `Operator "${opMeta.label}" requires a comparison value.`);
      } else if (opMeta.numericOnly && 'right' in cfg && typeof cfg.right === 'string') {
        const refCheck = extractReferencesFromValue(cfg.right);
        if (refCheck.refs.length === 0) {
          addNodeErr(
            node.id,
            `Numeric operator "${opMeta.label}" requires a finite number or {{...}} reference (not a plain string).`,
          );
        }
      }
    } else if (node.type === 'output') {
      const outputs = cfg.outputs;
      if (typeof outputs !== 'object' || outputs === null || Object.keys(outputs).length === 0) {
        addNodeErr(node.id, 'Final Result step must define at least one output field.');
      }
    }

    const { refs, errors: refSyntaxErrors } = extractReferencesFromValue(cfg);
    refSyntaxErrors.forEach((msg) => addNodeErr(node.id, msg));

    if (cycleNodes.size === 0) {
      const allowedPreds = strictPreds.get(node.id) ?? new Set<string>();
      for (const ref of refs) {
        if (ref.root === 'nodes' && ref.nodeId) {
          if (!nodeMap.has(ref.nodeId)) {
            addNodeErr(node.id, `Reference "{{${ref.path}}}" targets missing step "${ref.nodeId}".`);
          } else if (ref.nodeId === node.id) {
            addNodeErr(node.id, 'Step cannot reference its own output.');
          } else if (!allowedPreds.has(ref.nodeId)) {
            addNodeErr(
              node.id,
              `Reference "{{${ref.path}}}" is invalid because step "${ref.nodeId}" does not precede this step on every execution path.`,
            );
          }
        }
      }
    }
  }

  const valid =
    definitionErrors.length === 0 &&
    Object.keys(nodeErrors).length === 0 &&
    Object.keys(edgeErrors).length === 0;

  return {
    valid,
    definitionErrors,
    nodeErrors,
    edgeErrors,
    warnings,
  };
}

export interface OutputFieldSuggestion {
  path: string;
  label: string;
}

export function getSuggestedOutputFields(node: WorkflowNodeSchema): OutputFieldSuggestion[] {
  const prefix = `nodes.${node.id}.output`;
  const cfg = node.config ?? {};

  switch (node.type) {
    case 'input': {
      const reqFields = Array.isArray(cfg.requiredFields)
        ? cfg.requiredFields.map(String).filter(Boolean)
        : [];
      return reqFields.map((field) => ({
        path: `input.${field}`,
        label: `Workflow input "${field}"`,
      }));
    }
    case 'tool': {
      const toolName = String(cfg.toolName ?? '');
      if (toolName === 'summarize_text') {
        return [
          { path: `${prefix}.summary`, label: 'Summary text' },
          { path: `${prefix}.model`, label: 'AI model used' },
          { path: `${prefix}.reductionPercentage`, label: 'Reduction %' },
          { path: `${prefix}.summaryWordCount`, label: 'Summary word count' },
        ];
      }
      if (toolName === 'extract_structured_data') {
        const args = (cfg.arguments ?? {}) as Record<string, unknown>;
        const fields = Array.isArray(args.fields) ? args.fields.map(String).filter(Boolean) : [];
        return [
          { path: `${prefix}.data`, label: 'All extracted fields (JSON)' },
          ...fields.map((f) => ({
            path: `${prefix}.data.${f}`,
            label: `Extracted field "${f}"`,
          })),
          { path: `${prefix}.model`, label: 'AI model used' },
        ];
      }
      if (toolName === 'search_knowledge_base') {
        return [
          { path: `${prefix}.results`, label: 'Matching chunks list' },
          { path: `${prefix}.totalResults`, label: 'Result count' },
          { path: `${prefix}.sources`, label: 'Source metadata' },
          { path: `${prefix}.sourceReferences`, label: 'Source reference labels' },
        ];
      }
      if (toolName === 'ask_knowledge_base') {
        return [
          { path: `${prefix}.answer`, label: 'Grounded RAG answer' },
          { path: `${prefix}.sources`, label: 'Source metadata list' },
          { path: `${prefix}.sourceReferences`, label: 'Source reference labels' },
          { path: `${prefix}.insufficientContext`, label: 'Insufficient context flag' },
        ];
      }
      return [{ path: prefix, label: `Full output of ${node.id}` }];
    }
    case 'agent':
      return [
        { path: `${prefix}.answer`, label: 'Agent final answer' },
        { path: `${prefix}.status`, label: 'Agent completion status' },
        { path: `${prefix}.sources`, label: 'Agent source metadata' },
        { path: `${prefix}.sourceReferences`, label: 'Agent source references' },
        { path: `${prefix}.model`, label: 'AI model used' },
      ];
    case 'agent_team':
      return [
        { path: `${prefix}.finalAnswer`, label: 'Team final answer' },
        { path: `${prefix}.status`, label: 'Team status' },
        { path: `${prefix}.agentsExecuted`, label: 'Executed agent count' },
        { path: `${prefix}.totalStepsExecuted`, label: 'Aggregate steps executed' },
        { path: `${prefix}.sources`, label: 'Team source metadata' },
        { path: `${prefix}.sourceReferences`, label: 'Team source references' },
      ];
    case 'condition':
      return [
        { path: `${prefix}.result`, label: 'Boolean decision outcome' },
        { path: `${prefix}.branch`, label: 'Chosen branch ("true" / "false")' },
      ];
    case 'output':
      return [];
  }
}

export function extractRequiredInputFields(definition: WorkflowDefinitionSchema): string[] {
  const inputNode = definition.nodes.find((n) => n.id === definition.entryNode || n.type === 'input');
  const raw = inputNode?.config?.requiredFields;
  if (!Array.isArray(raw)) {
    return [];
  }
  return Array.from(new Set(raw.map(String).map((s) => s.trim()).filter(Boolean)));
}

export function validateWorkflowInputsClient(
  definition: WorkflowDefinitionSchema,
  inputs: Record<string, unknown>,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const keys = Object.keys(inputs);

  if (keys.length > MAX_WORKFLOW_INPUT_KEYS) {
    errors.push(`Workflow inputs cannot exceed ${MAX_WORKFLOW_INPUT_KEYS} keys.`);
  }

  for (const key of keys) {
    if (!key.trim() || UNSAFE_SEGMENTS.has(key)) {
      errors.push(`Invalid input field name "${key}".`);
    }
  }

  try {
    const serialized = JSON.stringify(inputs);
    if (serialized.length > MAX_WORKFLOW_INPUT_CHARS) {
      errors.push(
        `Serialized workflow inputs exceed ${MAX_WORKFLOW_INPUT_CHARS.toLocaleString()} characters.`,
      );
    }
  } catch {
    errors.push('Workflow inputs must be JSON-serializable.');
  }

  const required = extractRequiredInputFields(definition);
  const missing = required.filter((field) => {
    const val = inputs[field];
    if (val === undefined || val === null) return true;
    if (typeof val === 'string' && !val.trim()) return true;
    return false;
  });
  if (missing.length > 0) {
    errors.push(`Missing required workflow input(s): ${missing.join(', ')}.`);
  }

  return { valid: errors.length === 0, errors };
}

// Local device preset persistence (versioned + strict structural validation)
export interface SavedWorkflowPreset {
  id: string;
  savedAt: string;
  definition: WorkflowDefinitionSchema;
  presentation?: {
    viewport?: { x: number; y: number; zoom: number };
  };
}

interface SavedWorkflowEnvelopeV1 {
  version: 1;
  items: SavedWorkflowPreset[];
}

export function isValidWorkflowDefinitionShape(
  raw: unknown,
): raw is WorkflowDefinitionSchema {
  if (typeof raw !== 'object' || raw === null) return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== 'string' || !obj.name.trim()) return false;
  if (obj.description !== undefined && obj.description !== null && typeof obj.description !== 'string') {
    return false;
  }
  if (typeof obj.entryNode !== 'string' || !obj.entryNode.trim()) return false;
  if (
    obj.knowledgeBaseId !== undefined &&
    obj.knowledgeBaseId !== null &&
    typeof obj.knowledgeBaseId !== 'string'
  ) {
    return false;
  }
  if (!Array.isArray(obj.nodes) || obj.nodes.length === 0 || obj.nodes.length > MAX_WORKFLOW_NODES) {
    return false;
  }
  if (!Array.isArray(obj.edges) || obj.edges.length > MAX_WORKFLOW_EDGES) {
    return false;
  }

  for (const n of obj.nodes) {
    if (typeof n !== 'object' || n === null) return false;
    const nodeObj = n as Record<string, unknown>;
    if (typeof nodeObj.id !== 'string' || !NODE_ID_RE.test(nodeObj.id.trim())) return false;
    if (typeof nodeObj.type !== 'string' || !(nodeObj.type in WORKFLOW_NODE_TYPE_META)) {
      return false;
    }
    if (
      nodeObj.config !== undefined &&
      (typeof nodeObj.config !== 'object' || nodeObj.config === null || Array.isArray(nodeObj.config))
    ) {
      return false;
    }
  }

  for (const e of obj.edges) {
    if (typeof e !== 'object' || e === null) return false;
    const edgeObj = e as Record<string, unknown>;
    if (typeof edgeObj.source !== 'string' || !edgeObj.source.trim()) return false;
    if (typeof edgeObj.target !== 'string' || !edgeObj.target.trim()) return false;
    if (
      edgeObj.condition !== undefined &&
      edgeObj.condition !== null &&
      edgeObj.condition !== 'true' &&
      edgeObj.condition !== 'false'
    ) {
      return false;
    }
  }

  return true;
}

export function loadSavedWorkflowsFromStorage(userId?: string | null): SavedWorkflowPreset[] {
  const storageKey = resolveUserScopedStorageKey(SAVED_WORKFLOWS_STORAGE_KEY, userId);
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<SavedWorkflowEnvelopeV1>;
    if (parsed?.version !== 1 || !Array.isArray(parsed.items)) return [];
    return parsed.items.filter(
      (entry): entry is SavedWorkflowPreset =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof entry.id === 'string' &&
        typeof entry.savedAt === 'string' &&
        isValidWorkflowDefinitionShape(entry.definition),
    );
  } catch {
    return [];
  }
}

export function saveWorkflowPresetToStorage(options: {
  definition: WorkflowDefinitionSchema;
  viewport?: { x: number; y: number; zoom: number };
  overwriteId?: string;
  userId?: string | null;
}): { items: SavedWorkflowPreset[]; saved: boolean } {
  const storageKey = resolveUserScopedStorageKey(SAVED_WORKFLOWS_STORAGE_KEY, options.userId);
  const existing = loadSavedWorkflowsFromStorage(options.userId);
  const cleanDef: WorkflowDefinitionSchema = {
    ...structuredClone(options.definition),
    ...(stripZeroUuidSentinel(options.definition.knowledgeBaseId)
      ? { knowledgeBaseId: stripZeroUuidSentinel(options.definition.knowledgeBaseId) }
      : {}),
  };
  if (!cleanDef.knowledgeBaseId) {
    delete cleanDef.knowledgeBaseId;
  }

  const nextPreset: SavedWorkflowPreset = {
    id: options.overwriteId || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    savedAt: new Date().toISOString(),
    definition: cleanDef,
    ...(options.viewport ? { presentation: { viewport: options.viewport } } : {}),
  };

  const filtered = existing.filter((p) => p.id !== nextPreset.id);
  const updated = [nextPreset, ...filtered].slice(0, MAX_WORKFLOW_PRESETS);

  try {
    const envelope: SavedWorkflowEnvelopeV1 = { version: 1, items: updated };
    window.localStorage.setItem(storageKey, JSON.stringify(envelope));
    return { items: updated, saved: true };
  } catch {
    return { items: existing, saved: false };
  }
}

export function renameSavedWorkflowPresetInStorage(
  presetId: string,
  newName: string,
  userId?: string | null,
): { items: SavedWorkflowPreset[]; saved: boolean } {
  const storageKey = resolveUserScopedStorageKey(SAVED_WORKFLOWS_STORAGE_KEY, userId);
  const trimmed = newName.trim();
  if (!trimmed) return { items: loadSavedWorkflowsFromStorage(userId), saved: false };
  const updated = loadSavedWorkflowsFromStorage(userId).map((item) =>
    item.id === presetId
      ? {
          ...item,
          savedAt: new Date().toISOString(),
          definition: { ...item.definition, name: trimmed.slice(0, MAX_WORKFLOW_NAME_LENGTH) },
        }
      : item,
  );
  try {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({ version: 1, items: updated } satisfies SavedWorkflowEnvelopeV1),
    );
    return { items: updated, saved: true };
  } catch {
    return { items: loadSavedWorkflowsFromStorage(userId), saved: false };
  }
}

export function deleteSavedWorkflowPresetFromStorage(
  presetId: string,
  userId?: string | null,
): SavedWorkflowPreset[] {
  const storageKey = resolveUserScopedStorageKey(SAVED_WORKFLOWS_STORAGE_KEY, userId);
  const updated = loadSavedWorkflowsFromStorage(userId).filter((item) => item.id !== presetId);
  try {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({ version: 1, items: updated } satisfies SavedWorkflowEnvelopeV1),
    );
  } catch {
    // Ignore storage quota/restriction cleanly.
  }
  return updated;
}

export function parseImportedWorkflowJson(rawText: string): {
  valid: boolean;
  definition?: WorkflowDefinitionSchema;
  presentation?: SavedWorkflowPreset['presentation'];
  error?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { valid: false, error: 'Invalid JSON syntax.' };
  }

  let rawDef: unknown = parsed;
  let presentation: SavedWorkflowPreset['presentation'] | undefined;

  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'definition' in parsed &&
    isValidWorkflowDefinitionShape((parsed as Record<string, unknown>).definition)
  ) {
    const doc = parsed as Record<string, unknown>;
    rawDef = doc.definition;
    if (typeof doc.presentation === 'object' && doc.presentation !== null) {
      presentation = doc.presentation as SavedWorkflowPreset['presentation'];
    }
  }

  if (!isValidWorkflowDefinitionShape(rawDef)) {
    return {
      valid: false,
      error:
        'JSON must be a valid WorkflowDefinitionSchema (non-empty "name", "entryNode", 1–20 valid "nodes", and 0–40 "edges").',
    };
  }

  const sanitized: WorkflowDefinitionSchema = structuredClone(rawDef);
  const safeKb = stripZeroUuidSentinel(sanitized.knowledgeBaseId);
  if (safeKb) {
    sanitized.knowledgeBaseId = safeKb;
  } else {
    delete sanitized.knowledgeBaseId;
  }

  return {
    valid: true,
    definition: sanitized,
    presentation,
  };
}
