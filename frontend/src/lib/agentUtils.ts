import { isApiError } from '../api/client';
import { resolveUserScopedStorageKey } from './userStorageScope';
import type { StatusTone } from '../components/ui';
import type {
  AgentSourceSchema,
  AgentTeamDefinitionSchema,
  AgentTeamMemberSchema,
  AgentTeamTemplateSchema,
  AgentTraceStepSchema,
  ToolSchema,
} from '../types/api';

// Fixed & configurable backend limits verified from agent_service.py and agent_team_service.py
export const MAX_AGENT_TASK_LENGTH = 4_000;
export const DEFAULT_MAX_AGENT_STEPS = 5;
export const MAX_AGENT_STEPS_LIMIT = 10;
export const MAX_SINGLE_AGENT_TOOL_CALLS = 15;
export const MAX_SINGLE_AGENT_DURATION_SECONDS = 60;
export const MAX_TOOL_RESULT_CHARS = 8_000;

export const MAX_TEAM_NAME_LENGTH = 120;
export const MAX_TEAM_DESCRIPTION_LENGTH = 1_000;
export const MAX_TEAM_AGENTS = 4;
export const DEFAULT_TEAM_AGENT_STEPS = 3;
export const MAX_TEAM_AGENT_STEPS = 5;
export const MAX_TEAM_AGGREGATE_ITERATIONS = 20;
export const MAX_TEAM_AGGREGATE_TOOL_CALLS = 15;
export const MAX_TEAM_DURATION_SECONDS = 180;
export const MAX_TEAM_TASK_LENGTH = 4_000;
export const MAX_AGENT_ID_LENGTH = 64;
export const MAX_AGENT_NAME_LENGTH = 120;
export const MAX_AGENT_ROLE_LENGTH = 200;
export const MAX_AGENT_INSTRUCTIONS_LENGTH = 2_000;
export const MAX_HANDOFF_ENTRY_CHARS = 900;
export const MAX_HANDOFF_CONTEXT_CHARS = 3_000;

export const ZERO_UUID_SENTINEL = '00000000-0000-0000-0000-000000000000';
export const SAVED_TEAMS_STORAGE_KEY = 'agentflow.savedAgentTeams.v1';

const AGENT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ToolPresentationMeta {
  friendlyName: string;
  exampleSummary: string;
}

const KNOWN_TOOL_META: Record<string, ToolPresentationMeta> = {
  summarize_text: {
    friendlyName: 'Summarize Text',
    exampleSummary: 'Example: Turn a multi-paragraph quarterly report into a concise bulleted summary.',
  },
  extract_structured_data: {
    friendlyName: 'Extract Information',
    exampleSummary: 'Example: Pull structured fields such as customer name, date, and dollar total into JSON.',
  },
  search_knowledge_base: {
    friendlyName: 'Search Documents',
    exampleSummary: 'Example: Find the top document segments matching "annual paid leave carryover rules".',
  },
  ask_knowledge_base: {
    friendlyName: 'Ask Documents',
    exampleSummary: 'Example: Answer a specific policy question strictly from indexed documents with [Source N] citations.',
  },
};

function humanizeSnakeCase(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function getToolPresentation(toolName: string): ToolPresentationMeta {
  if (toolName in KNOWN_TOOL_META) {
    return KNOWN_TOOL_META[toolName];
  }
  return {
    friendlyName: humanizeSnakeCase(toolName) || toolName,
    exampleSummary: 'Registered backend AI tool available for execution when permitted.',
  };
}

export interface ToolParameterInfo {
  name: string;
  required: boolean;
  typeLabel: string;
  description: string;
  constraints: string[];
}

export function extractToolParameters(tool: ToolSchema): ToolParameterInfo[] {
  const schema = tool.inputSchema ?? {};
  const properties =
    typeof schema.properties === 'object' && schema.properties !== null
      ? (schema.properties as Record<string, Record<string, unknown>>)
      : {};
  const requiredSet = new Set(
    Array.isArray(schema.required) ? schema.required.map(String) : [],
  );

  return Object.entries(properties).map(([name, prop]) => {
    const typeLabel = typeof prop.type === 'string' ? prop.type : 'any';
    const description =
      typeof prop.description === 'string' ? prop.description : 'No description provided.';
    const constraints: string[] = [];

    if (Array.isArray(prop.enum)) {
      constraints.push(`Allowed: ${prop.enum.join(', ')}`);
    }
    if (typeof prop.minLength === 'number') {
      constraints.push(`Min length: ${prop.minLength}`);
    }
    if (typeof prop.maxLength === 'number') {
      constraints.push(`Max length: ${Number(prop.maxLength).toLocaleString()}`);
    }
    if (typeof prop.minimum === 'number') {
      constraints.push(`Min: ${prop.minimum}`);
    }
    if (typeof prop.maximum === 'number') {
      constraints.push(`Max: ${prop.maximum}`);
    }
    if (typeof prop.minItems === 'number') {
      constraints.push(`Min items: ${prop.minItems}`);
    }
    if (typeof prop.maxItems === 'number') {
      constraints.push(`Max items: ${prop.maxItems}`);
    }

    return {
      name,
      required: requiredSet.has(name),
      typeLabel,
      description,
      constraints,
    };
  });
}

export function getAgentStatusMeta(rawStatus: string): {
  label: string;
  tone: StatusTone;
  description: string;
} {
  switch (rawStatus) {
    case 'completed':
      return {
        label: 'Completed',
        tone: 'completed',
        description: 'Execution finished normally with a final answer.',
      };
    case 'max_steps_reached':
      return {
        label: 'Max Steps Reached',
        tone: 'budget_exhausted',
        description: 'Stopped after reaching the configured maximum execution steps.',
      };
    case 'max_tool_calls_reached':
      return {
        label: 'Tool Call Limit Reached',
        tone: 'budget_exhausted',
        description: 'Stopped after hitting the safety cap of 15 tool calls.',
      };
    case 'timed_out':
      return {
        label: 'Timed Out',
        tone: 'timed_out',
        description: 'Stopped because execution exceeded the maximum allowed duration.',
      };
    case 'budget_exhausted':
      return {
        label: 'Execution Limit Reached',
        tone: 'budget_exhausted',
        description: 'Team stopped after reaching step, iteration, or tool-call budget limits.',
      };
    case 'failed':
      return {
        label: 'Failed',
        tone: 'failed',
        description: 'Execution stopped due to a validation, tool, or AI provider error.',
      };
    case 'not_executed':
      return {
        label: 'Not Executed',
        tone: 'neutral',
        description: 'This agent did not run because an earlier team step stopped execution.',
      };
    default:
      return {
        label: humanizeSnakeCase(rawStatus) || 'Unknown',
        tone: 'neutral',
        description: `Status: ${rawStatus}`,
      };
  }
}

export interface SingleAgentValidationResult {
  valid: boolean;
  trimmedTask: string;
  maxSteps: number;
  knowledgeBaseId?: string;
  errors: {
    task?: string;
    maxSteps?: string;
    knowledgeBaseId?: string;
  };
}

export function validateSingleAgentInput(options: {
  task: string;
  maxStepsInput: string;
  knowledgeBaseId: string;
}): SingleAgentValidationResult {
  const errors: { task?: string; maxSteps?: string; knowledgeBaseId?: string } = {};
  const trimmedTask = options.task.trim();

  if (!trimmedTask) {
    errors.task = 'Please describe a task for the agent to perform.';
  } else if (trimmedTask.length > MAX_AGENT_TASK_LENGTH) {
    errors.task = `Task cannot exceed ${MAX_AGENT_TASK_LENGTH.toLocaleString()} characters.`;
  }

  let maxSteps = DEFAULT_MAX_AGENT_STEPS;
  const trimmedSteps = options.maxStepsInput.trim();
  if (trimmedSteps !== '') {
    if (!/^-?\d+$/.test(trimmedSteps)) {
      errors.maxSteps = 'Maximum execution steps must be a whole number.';
    } else {
      const parsed = Number(trimmedSteps);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_AGENT_STEPS_LIMIT) {
        errors.maxSteps = `Maximum execution steps must be between 1 and ${MAX_AGENT_STEPS_LIMIT}.`;
      } else {
        maxSteps = parsed;
      }
    }
  }

  const trimmedKb = options.knowledgeBaseId.trim();
  if (trimmedKb && !UUID_RE.test(trimmedKb)) {
    errors.knowledgeBaseId = 'Knowledge base ID must be a valid UUID.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    trimmedTask,
    maxSteps,
    ...(trimmedKb ? { knowledgeBaseId: trimmedKb } : {}),
    errors,
  };
}

export interface PartialAgentExecutionPayload {
  status: string;
  model: string | null;
  knowledgeBaseId: string | null;
  stepsExecuted: number;
  totalToolCalls: number;
  durationMs: number;
  sources: AgentSourceSchema[];
  sourceReferences: string[];
  trace: AgentTraceStepSchema[];
  error?: { code: string; message: string } | null;
}

export function parsePartialAgentExecution(
  raw: Record<string, unknown> | null | undefined,
): PartialAgentExecutionPayload | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const trace = Array.isArray(raw.trace) ? (raw.trace as AgentTraceStepSchema[]) : [];
  const sources = Array.isArray(raw.sources) ? (raw.sources as AgentSourceSchema[]) : [];
  const sourceReferences = Array.isArray(raw.sourceReferences)
    ? raw.sourceReferences.map(String)
    : [];

  return {
    status: typeof raw.status === 'string' ? raw.status : 'failed',
    model: typeof raw.model === 'string' ? raw.model : null,
    knowledgeBaseId:
      typeof raw.knowledgeBaseId === 'string' ? raw.knowledgeBaseId : null,
    stepsExecuted: typeof raw.stepsExecuted === 'number' ? raw.stepsExecuted : 0,
    totalToolCalls: typeof raw.totalToolCalls === 'number' ? raw.totalToolCalls : 0,
    durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : 0,
    sources,
    sourceReferences,
    trace,
    error:
      raw.error && typeof raw.error === 'object'
        ? {
            code: String((raw.error as Record<string, unknown>).code ?? 'AGENT_FAILED'),
            message: String((raw.error as Record<string, unknown>).message ?? ''),
          }
        : null,
  };
}

export function templateToEditableTeam(
  template: AgentTeamTemplateSchema,
): AgentTeamDefinitionSchema {
  const rawKb = template.definition.knowledgeBaseId?.trim();
  const safeKb = rawKb && rawKb !== ZERO_UUID_SENTINEL ? rawKb : undefined;

  return {
    name: template.definition.name,
    description: template.definition.description ?? template.description,
    ...(safeKb ? { knowledgeBaseId: safeKb } : {}),
    agents: template.definition.agents.map((member) => ({
      id: member.id,
      name: member.name,
      role: member.role,
      instructions: member.instructions,
      allowedTools: [...member.allowedTools],
      maxSteps: member.maxSteps ?? DEFAULT_TEAM_AGENT_STEPS,
    })),
  };
}

export function generateUniqueAgentId(existingIds: string[]): string {
  const taken = new Set(existingIds);
  let idx = existingIds.length + 1;
  while (taken.has(`agent_${idx}`)) {
    idx += 1;
  }
  return `agent_${idx}`;
}

export function reorderTeamMembers(
  agents: AgentTeamMemberSchema[],
  index: number,
  direction: 'up' | 'down',
): AgentTeamMemberSchema[] {
  const targetIdx = direction === 'up' ? index - 1 : index + 1;
  if (targetIdx < 0 || targetIdx >= agents.length) {
    return agents;
  }
  const next = [...agents];
  const [moved] = next.splice(index, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

export function buildTeamDefinitionPayload(
  draft: AgentTeamDefinitionSchema,
): AgentTeamDefinitionSchema {
  const trimmedName = draft.name.trim();
  const trimmedDesc = (draft.description ?? '').trim();
  const trimmedKb = (draft.knowledgeBaseId ?? '').trim();

  return {
    name: trimmedName,
    ...(trimmedDesc ? { description: trimmedDesc } : {}),
    ...(trimmedKb ? { knowledgeBaseId: trimmedKb } : {}),
    agents: draft.agents.map((member) => ({
      id: member.id.trim(),
      name: member.name.trim(),
      role: member.role.trim(),
      instructions: member.instructions.trim(),
      allowedTools: [...member.allowedTools],
      maxSteps: member.maxSteps ?? DEFAULT_TEAM_AGENT_STEPS,
    })),
  };
}

export function serializeTeamValidationKey(draft: AgentTeamDefinitionSchema): string {
  return JSON.stringify(buildTeamDefinitionPayload(draft));
}

export interface MemberValidationErrors {
  id?: string;
  name?: string;
  role?: string;
  instructions?: string;
  maxSteps?: string;
  allowedTools?: string;
}

export interface TeamDraftValidationResult {
  validForValidate: boolean;
  validForRun: boolean;
  teamErrors: {
    name?: string;
    description?: string;
    knowledgeBaseId?: string;
    agents?: string;
  };
  taskError?: string;
  memberErrors: Record<number, MemberValidationErrors>;
  warnings: string[];
}

export function validateTeamDraftClient(options: {
  team: AgentTeamDefinitionSchema;
  task: string;
  toolsByName: Map<string, ToolSchema>;
}): TeamDraftValidationResult {
  const { team, task, toolsByName } = options;
  const teamErrors: TeamDraftValidationResult['teamErrors'] = {};
  const memberErrors: Record<number, MemberValidationErrors> = {};
  const warnings: string[] = [];

  const trimmedName = team.name.trim();
  if (!trimmedName) {
    teamErrors.name = 'Team name is required.';
  } else if (trimmedName.length > MAX_TEAM_NAME_LENGTH) {
    teamErrors.name = `Team name exceeds ${MAX_TEAM_NAME_LENGTH} characters.`;
  }

  const trimmedDesc = (team.description ?? '').trim();
  if (trimmedDesc.length > MAX_TEAM_DESCRIPTION_LENGTH) {
    teamErrors.description = `Team description exceeds ${MAX_TEAM_DESCRIPTION_LENGTH} characters.`;
  }

  const trimmedKb = (team.knowledgeBaseId ?? '').trim();
  if (trimmedKb && !UUID_RE.test(trimmedKb)) {
    teamErrors.knowledgeBaseId = 'Knowledge base scope must be a valid UUID.';
  }

  if (team.agents.length === 0) {
    teamErrors.agents = 'Team must include at least 1 agent.';
  } else if (team.agents.length > MAX_TEAM_AGENTS) {
    teamErrors.agents = `Team cannot exceed ${MAX_TEAM_AGENTS} agents.`;
  }

  const seenIds = new Set<string>();
  let totalDeclaredSteps = 0;

  team.agents.forEach((member, idx) => {
    const errs: MemberValidationErrors = {};
    const mId = member.id.trim();

    if (!mId || !AGENT_ID_RE.test(mId)) {
      errs.id = 'ID must use 1–64 letters, numbers, "_" or "-".';
    } else if (seenIds.has(mId)) {
      errs.id = `Duplicate agent ID "${mId}" is not allowed.`;
    } else {
      seenIds.add(mId);
    }

    const mName = member.name.trim();
    if (!mName) {
      errs.name = 'Agent name is required.';
    } else if (mName.length > MAX_AGENT_NAME_LENGTH) {
      errs.name = `Exceeds ${MAX_AGENT_NAME_LENGTH} characters.`;
    }

    const mRole = member.role.trim();
    if (!mRole) {
      errs.role = 'Agent role is required.';
    } else if (mRole.length > MAX_AGENT_ROLE_LENGTH) {
      errs.role = `Exceeds ${MAX_AGENT_ROLE_LENGTH} characters.`;
    }

    const mInstructions = member.instructions.trim();
    if (!mInstructions) {
      errs.instructions = 'Operating instructions are required.';
    } else if (mInstructions.length > MAX_AGENT_INSTRUCTIONS_LENGTH) {
      errs.instructions = `Exceeds ${MAX_AGENT_INSTRUCTIONS_LENGTH.toLocaleString()} characters.`;
    }

    const steps = member.maxSteps ?? DEFAULT_TEAM_AGENT_STEPS;
    if (!Number.isInteger(steps) || steps < 1 || steps > MAX_TEAM_AGENT_STEPS) {
      errs.maxSteps = `Steps must be between 1 and ${MAX_TEAM_AGENT_STEPS}.`;
    } else {
      totalDeclaredSteps += steps;
    }

    for (const toolName of member.allowedTools) {
      const spec = toolsByName.get(toolName);
      if (toolsByName.size > 0 && !spec) {
        errs.allowedTools = `Tool "${toolName}" is not registered on the backend.`;
        break;
      }
      if (spec?.requiresKnowledgeBase && !trimmedKb) {
        errs.allowedTools = `Tool "${toolName}" requires selecting a team knowledge base.`;
        break;
      }
    }

    if (Object.keys(errs).length > 0) {
      memberErrors[idx] = errs;
    }
  });

  if (totalDeclaredSteps > MAX_TEAM_AGGREGATE_ITERATIONS) {
    warnings.push(
      `Combined agent steps (${totalDeclaredSteps}) exceed the ${MAX_TEAM_AGGREGATE_ITERATIONS}-iteration team cap; later agents may receive truncated step budgets.`,
    );
  }

  let taskError: string | undefined;
  const trimmedTask = task.trim();
  if (!trimmedTask) {
    taskError = 'Please enter a task for the team to collaborate on.';
  } else if (trimmedTask.length > MAX_TEAM_TASK_LENGTH) {
    taskError = `Task cannot exceed ${MAX_TEAM_TASK_LENGTH.toLocaleString()} characters.`;
  }

  const validForValidate =
    Object.keys(teamErrors).length === 0 && Object.keys(memberErrors).length === 0;
  const validForRun = validForValidate && !taskError;

  return {
    validForValidate,
    validForRun,
    teamErrors,
    taskError,
    memberErrors,
    warnings,
  };
}

// Local configuration persistence ("Saved on this device" — versioned & validated)
export interface SavedTeamPreset {
  id: string;
  savedAt: string;
  definition: AgentTeamDefinitionSchema;
}

interface SavedTeamsEnvelopeV1 {
  version: 1;
  items: SavedTeamPreset[];
}

function isValidMemberShape(raw: unknown): raw is AgentTeamMemberSchema {
  if (typeof raw !== 'object' || raw === null) {
    return false;
  }
  const m = raw as Record<string, unknown>;
  return (
    typeof m.id === 'string' &&
    typeof m.name === 'string' &&
    typeof m.role === 'string' &&
    typeof m.instructions === 'string' &&
    Array.isArray(m.allowedTools) &&
    m.allowedTools.every((t) => typeof t === 'string') &&
    (m.maxSteps === undefined ||
      (typeof m.maxSteps === 'number' && Number.isInteger(m.maxSteps)))
  );
}

export function isValidTeamDefinitionShape(raw: unknown): raw is AgentTeamDefinitionSchema {
  if (typeof raw !== 'object' || raw === null) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== 'string' || !obj.name.trim()) {
    return false;
  }
  if (obj.description !== undefined && typeof obj.description !== 'string') {
    return false;
  }
  if (obj.knowledgeBaseId !== undefined && typeof obj.knowledgeBaseId !== 'string') {
    return false;
  }
  if (
    !Array.isArray(obj.agents) ||
    obj.agents.length === 0 ||
    obj.agents.length > MAX_TEAM_AGENTS
  ) {
    return false;
  }
  return obj.agents.every(isValidMemberShape);
}

export function loadSavedTeamsFromStorage(userId?: string | null): SavedTeamPreset[] {
  const storageKey = resolveUserScopedStorageKey(SAVED_TEAMS_STORAGE_KEY, userId);
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as Partial<SavedTeamsEnvelopeV1>;
    if (parsed?.version !== 1 || !Array.isArray(parsed.items)) {
      return [];
    }
    return parsed.items.filter(
      (entry): entry is SavedTeamPreset =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof entry.id === 'string' &&
        typeof entry.savedAt === 'string' &&
        isValidTeamDefinitionShape(entry.definition),
    );
  } catch {
    return [];
  }
}

export function saveTeamPresetToStorage(
  definition: AgentTeamDefinitionSchema,
  userId?: string | null,
): SavedTeamPreset[] {
  const storageKey = resolveUserScopedStorageKey(SAVED_TEAMS_STORAGE_KEY, userId);
  const sanitizedDef = buildTeamDefinitionPayload(definition);
  const existing = loadSavedTeamsFromStorage(userId);
  const nextItem: SavedTeamPreset = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    savedAt: new Date().toISOString(),
    definition: sanitizedDef,
  };
  const updated = [nextItem, ...existing].slice(0, 20);
  try {
    const envelope: SavedTeamsEnvelopeV1 = { version: 1, items: updated };
    window.localStorage.setItem(storageKey, JSON.stringify(envelope));
  } catch {
    // Ignore quota errors cleanly.
  }
  return updated;
}

export function deleteSavedTeamPresetFromStorage(
  presetId: string,
  userId?: string | null,
): SavedTeamPreset[] {
  const storageKey = resolveUserScopedStorageKey(SAVED_TEAMS_STORAGE_KEY, userId);
  const updated = loadSavedTeamsFromStorage(userId).filter((item) => item.id !== presetId);
  try {
    const envelope: SavedTeamsEnvelopeV1 = { version: 1, items: updated };
    window.localStorage.setItem(storageKey, JSON.stringify(envelope));
  } catch {
    // Ignore storage restrictions cleanly.
  }
  return updated;
}

export function parseImportedTeamJson(rawText: string): {
  valid: boolean;
  definition?: AgentTeamDefinitionSchema;
  error?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { valid: false, error: 'Invalid JSON syntax.' };
  }
  if (!isValidTeamDefinitionShape(parsed)) {
    return {
      valid: false,
      error:
        'JSON must match AgentTeamDefinition (non-empty "name" and 1–4 valid "agents" items).',
    };
  }
  return {
    valid: true,
    definition: buildTeamDefinitionPayload(parsed),
  };
}

export function splitAgentSourcesByCitation(sources: AgentSourceSchema[]): {
  citedSources: AgentSourceSchema[];
  retrievedOnlySources: AgentSourceSchema[];
} {
  const citedSources: AgentSourceSchema[] = [];
  const retrievedOnlySources: AgentSourceSchema[] = [];

  for (const src of sources) {
    if (src.cited) {
      citedSources.push(src);
    } else {
      retrievedOnlySources.push(src);
    }
  }
  return { citedSources, retrievedOnlySources };
}

export function isUncertainExecutionError(error: unknown): boolean {
  return isApiError(error) && (error.isNetworkError || error.isTimeout);
}
