import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '../../api/client';
import {
  buildTeamDefinitionPayload,
  DEFAULT_MAX_AGENT_STEPS,
  DEFAULT_TEAM_AGENT_STEPS,
  deleteSavedTeamPresetFromStorage,
  extractToolParameters,
  generateUniqueAgentId,
  getAgentStatusMeta,
  getToolPresentation,
  isUncertainExecutionError,
  loadSavedTeamsFromStorage,
  MAX_AGENT_STEPS_LIMIT,
  MAX_AGENT_TASK_LENGTH,
  MAX_TEAM_AGENTS,
  MAX_TEAM_AGENT_STEPS,
  parseImportedTeamJson,
  parsePartialAgentExecution,
  reorderTeamMembers,
  SAVED_TEAMS_STORAGE_KEY,
  saveTeamPresetToStorage,
  serializeTeamValidationKey,
  splitAgentSourcesByCitation,
  templateToEditableTeam,
  validateSingleAgentInput,
  validateTeamDraftClient,
  ZERO_UUID_SENTINEL,
} from '../agentUtils';
import type {
  AgentSourceSchema,
  AgentTeamDefinitionSchema,
  AgentTeamTemplateSchema,
  ToolSchema,
} from '../../types/api';

const SAMPLE_TOOLS: ToolSchema[] = [
  {
    name: 'summarize_text',
    description: 'Summarize long text concisely.',
    requiresKnowledgeBase: false,
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: {
          type: 'string',
          description: 'Input text to summarize.',
          minLength: 10,
          maxLength: 50000,
        },
        maxLength: {
          type: 'integer',
          description: 'Max words.',
          minimum: 20,
          maximum: 500,
        },
      },
    },
  },
  {
    name: 'ask_knowledge_base',
    description: 'Answer from documents.',
    requiresKnowledgeBase: true,
    inputSchema: {
      type: 'object',
      required: ['question'],
      properties: {
        question: { type: 'string', description: 'User question.' },
      },
    },
  },
];

const SAMPLE_TEAM: AgentTeamDefinitionSchema = {
  name: 'Research & Review',
  description: 'Two-step research workflow',
  knowledgeBaseId: '11111111-1111-4111-8111-111111111111',
  agents: [
    {
      id: 'researcher',
      name: 'Researcher',
      role: 'Gather evidence',
      instructions: 'Find grounded facts in the KB.',
      allowedTools: ['ask_knowledge_base'],
      maxSteps: 3,
    },
    {
      id: 'reviewer',
      name: 'Reviewer',
      role: 'Synthesize output',
      instructions: 'Review the draft clearly.',
      allowedTools: ['summarize_text'],
      maxSteps: 2,
    },
  ],
};

describe('Module 13D agentUtils', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('provides friendly presentation and parameter extraction for known and unknown tools', () => {
    expect(getToolPresentation('summarize_text').friendlyName).toBe('Summarize Text');
    expect(getToolPresentation('custom_sql_checker').friendlyName).toBe('Custom Sql Checker');

    const params = extractToolParameters(SAMPLE_TOOLS[0]);
    expect(params).toHaveLength(2);
    expect(params[0]).toMatchObject({
      name: 'text',
      required: true,
      typeLabel: 'string',
    });
    expect(params[0].constraints).toContain('Min length: 10');
    expect(params[0].constraints).toContain('Max length: 50,000');
    expect(params[1].constraints).toEqual(['Min: 20', 'Max: 500']);
  });

  it('validates single-agent task, maxSteps bounds, and optional KB UUID', () => {
    const empty = validateSingleAgentInput({
      task: '   ',
      maxStepsInput: '',
      knowledgeBaseId: '',
    });
    expect(empty.valid).toBe(false);
    expect(empty.errors.task).toMatch(/describe a task/i);
    expect(empty.maxSteps).toBe(DEFAULT_MAX_AGENT_STEPS);

    const badSteps = validateSingleAgentInput({
      task: 'Summarize notes',
      maxStepsInput: String(MAX_AGENT_STEPS_LIMIT + 1),
      knowledgeBaseId: 'not-a-uuid',
    });
    expect(badSteps.valid).toBe(false);
    expect(badSteps.errors.maxSteps).toMatch(/between 1 and 10/i);
    expect(badSteps.errors.knowledgeBaseId).toMatch(/valid UUID/i);

    const tooLongTask = validateSingleAgentInput({
      task: 'x'.repeat(MAX_AGENT_TASK_LENGTH + 1),
      maxStepsInput: '5',
      knowledgeBaseId: '',
    });
    expect(tooLongTask.valid).toBe(false);
    expect(tooLongTask.errors.task).toMatch(/4,000 characters/i);

    const valid = validateSingleAgentInput({
      task: '  Analyze Q4 revenue  ',
      maxStepsInput: '4',
      knowledgeBaseId: '11111111-1111-4111-8111-111111111111',
    });
    expect(valid).toEqual({
      valid: true,
      trimmedTask: 'Analyze Q4 revenue',
      maxSteps: 4,
      knowledgeBaseId: '11111111-1111-4111-8111-111111111111',
      errors: {},
    });
  });

  it('maps built-in templates and strips ZERO_UUID_SENTINEL to undefined', () => {
    const template: AgentTeamTemplateSchema = {
      id: 'research-and-review',
      title: 'Research and Review',
      description: 'Template desc',
      requiresKnowledgeBase: true,
      definition: {
        name: 'Research and Review',
        description: 'Built-in flow',
        knowledgeBaseId: ZERO_UUID_SENTINEL,
        agents: [
          {
            id: 'researcher',
            name: 'Researcher',
            role: 'Analyst',
            instructions: 'Search docs.',
            allowedTools: ['search_knowledge_base'],
          },
        ],
      },
    };

    const editable = templateToEditableTeam(template);
    expect(editable.knowledgeBaseId).toBeUndefined();
    expect(editable.agents[0].maxSteps).toBe(DEFAULT_TEAM_AGENT_STEPS);
    expect(editable.agents[0].allowedTools).toEqual(['search_knowledge_base']);
  });

  it('generates unique sequential member IDs and preserves IDs when reordering', () => {
    expect(generateUniqueAgentId(['agent_1', 'agent_3'])).toBe('agent_4');
    expect(generateUniqueAgentId(['researcher'])).toBe('agent_2');

    const reordered = reorderTeamMembers(SAMPLE_TEAM.agents, 0, 'down');
    expect(reordered.map((a) => a.id)).toEqual(['reviewer', 'researcher']);

    // Out-of-bounds reorder returns original reference untouched
    expect(reorderTeamMembers(SAMPLE_TEAM.agents, 0, 'up')).toBe(SAMPLE_TEAM.agents);
  });

  it('detects duplicate IDs, agent limits, step limits, and KB scope mismatches in validateTeamDraftClient', () => {
    const toolsByName = new Map(SAMPLE_TOOLS.map((t) => [t.name, t]));

    // Valid team
    const ok = validateTeamDraftClient({
      team: SAMPLE_TEAM,
      task: 'Compare quarterly goals',
      toolsByName,
    });
    expect(ok.validForValidate).toBe(true);
    expect(ok.validForRun).toBe(true);

    // Duplicate IDs + missing KB for KB tool + invalid maxSteps + too many agents
    const brokenTeam: AgentTeamDefinitionSchema = {
      name: 'Broken Team',
      agents: Array.from({ length: MAX_TEAM_AGENTS + 1 }, (_, i) => ({
        id: 'dup_id',
        name: `Agent ${i + 1}`,
        role: 'Role',
        instructions: 'Do work',
        allowedTools: ['ask_knowledge_base'],
        maxSteps: MAX_TEAM_AGENT_STEPS + 1,
      })),
    };
    const invalid = validateTeamDraftClient({
      team: brokenTeam,
      task: '',
      toolsByName,
    });
    expect(invalid.validForValidate).toBe(false);
    expect(invalid.validForRun).toBe(false);
    expect(invalid.teamErrors.agents).toMatch(/cannot exceed 4 agents/i);
    expect(invalid.taskError).toMatch(/enter a task/i);
    expect(invalid.memberErrors[1].id).toMatch(/Duplicate agent ID "dup_id"/i);
    expect(invalid.memberErrors[0].maxSteps).toMatch(/between 1 and 5/i);
    expect(invalid.memberErrors[0].allowedTools).toMatch(/requires selecting a team knowledge base/i);
  });

  it('produces stable validation keys when whitespace-trimmed payloads match', () => {
    const k1 = serializeTeamValidationKey(SAMPLE_TEAM);
    const k2 = serializeTeamValidationKey({
      ...SAMPLE_TEAM,
      name: '  Research & Review  ',
      description: '  Two-step research workflow ',
    });
    expect(k1).toBe(k2);
    expect(buildTeamDefinitionPayload(SAMPLE_TEAM).agents).toHaveLength(2);
  });

  it('persists, deletes, and guards malformed JSON in localStorage team presets', () => {
    const savedList = saveTeamPresetToStorage(SAMPLE_TEAM);
    expect(savedList).toHaveLength(1);
    expect(savedList[0].definition.name).toBe('Research & Review');

    const loaded = loadSavedTeamsFromStorage();
    expect(loaded).toHaveLength(1);

    const afterDelete = deleteSavedTeamPresetFromStorage(loaded[0].id);
    expect(afterDelete).toHaveLength(0);

    // Malformed JSON and wrong schema version degrade safely to []
    window.localStorage.setItem(SAVED_TEAMS_STORAGE_KEY, '{not-json');
    expect(loadSavedTeamsFromStorage()).toEqual([]);

    window.localStorage.setItem(
      SAVED_TEAMS_STORAGE_KEY,
      JSON.stringify({ version: 99, items: [{}] }),
    );
    expect(loadSavedTeamsFromStorage()).toEqual([]);
  });

  it('validates imported team JSON cleanly', () => {
    expect(parseImportedTeamJson('{bad')).toMatchObject({ valid: false });
    expect(parseImportedTeamJson(JSON.stringify({ name: 'Empty', agents: [] }))).toMatchObject({
      valid: false,
    });

    const parsed = parseImportedTeamJson(JSON.stringify(SAMPLE_TEAM));
    expect(parsed.valid).toBe(true);
    expect(parsed.definition?.agents).toHaveLength(2);
  });

  it('parses partial execution payloads, splits cited vs retrieved sources, and detects uncertain errors', () => {
    const partial = parsePartialAgentExecution({
      status: 'failed',
      model: 'gemini-2.5-flash',
      knowledgeBaseId: null,
      stepsExecuted: 2,
      totalToolCalls: 1,
      durationMs: 1450,
      sources: [],
      sourceReferences: ['[Source 1]'],
      trace: [
        {
          step: 1,
          toolName: 'summarize_text',
          arguments: { text: 'hello' },
          status: 'completed',
          durationMs: 250,
          resultSummary: 'Summarized.',
          error: null,
        },
      ],
      error: { code: 'AI_PROVIDER_ERROR', message: 'Upstream 503' },
    });
    expect(partial?.stepsExecuted).toBe(2);
    expect(partial?.trace).toHaveLength(1);
    expect(partial?.error?.code).toBe('AI_PROVIDER_ERROR');
    expect(parsePartialAgentExecution(null)).toBeNull();

    const sources: AgentSourceSchema[] = [
      {
        reference: '[Source 1]',
        documentId: 'd1',
        filename: 'policy.txt',
        chunkId: 'c1',
        chunkIndex: 0,
        score: 0.92,
        cited: true,
      },
      {
        reference: '[Source 2]',
        documentId: 'd1',
        filename: 'policy.txt',
        chunkId: 'c2',
        chunkIndex: 1,
        score: 0.45,
        cited: false,
      },
    ];
    const split = splitAgentSourcesByCitation(sources);
    expect(split.citedSources).toHaveLength(1);
    expect(split.retrievedOnlySources).toHaveLength(1);

    expect(
      isUncertainExecutionError(
        new ApiError({ message: 'Timeout', status: 0, code: 'TIMEOUT', isTimeout: true }),
      ),
    ).toBe(true);
    expect(
      isUncertainExecutionError(
        new ApiError({
          message: 'Network lost',
          status: 0,
          code: 'NETWORK_ERROR',
          isNetworkError: true,
        }),
      ),
    ).toBe(true);
    expect(
      isUncertainExecutionError(
        new ApiError({ message: 'Bad request', status: 400, code: 'BAD_REQUEST' }),
      ),
    ).toBe(false);

    expect(getAgentStatusMeta('not_executed')).toMatchObject({
      label: 'Not Executed',
      tone: 'neutral',
    });
  });
});
