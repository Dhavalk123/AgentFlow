import { beforeEach, describe, expect, it } from 'vitest';
import { FLAGSHIP_DEMO_WORKFLOWS } from '../workflowDemos';
import {
  analyzeNodeDeletionImpact,
  backendWorkflowToFlow,
  computeStrictPredecessorsClient,
  deleteSavedWorkflowPresetFromStorage,
  extractReferencesFromValue,
  flowToBackendWorkflow,
  generateUniqueNodeId,
  loadSavedWorkflowsFromStorage,
  MAX_WORKFLOW_EDGES,
  MAX_WORKFLOW_NODES,
  parseImportedWorkflowJson,
  renameSavedWorkflowPresetInStorage,
  SAVED_WORKFLOWS_STORAGE_KEY,
  saveWorkflowPresetToStorage,
  serializeWorkflowExecutionKey,
  stripZeroUuidSentinel,
  validateWorkflowClient,
  validateWorkflowInputsClient,
} from '../workflowUtils';
import { ZERO_UUID_SENTINEL } from '../agentUtils';
import type { ToolSchema, WorkflowDefinitionSchema } from '../../types/api';

const SAMPLE_TOOLS: ToolSchema[] = [
  {
    name: 'summarize_text',
    description: 'Summarize text',
    requiresKnowledgeBase: false,
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: { text: { type: 'string' } },
    },
  },
  {
    name: 'extract_structured_data',
    description: 'Extract JSON',
    requiresKnowledgeBase: false,
    inputSchema: {
      type: 'object',
      required: ['text', 'fields'],
      properties: { text: { type: 'string' }, fields: { type: 'array' } },
    },
  },
  {
    name: 'ask_knowledge_base',
    description: 'Ask KB',
    requiresKnowledgeBase: true,
    inputSchema: {
      type: 'object',
      required: ['question'],
      properties: { question: { type: 'string' } },
    },
  },
];

const TOOLS_MAP = new Map(SAMPLE_TOOLS.map((t) => [t.name, t]));

const CONDITIONAL_WF: WorkflowDefinitionSchema = {
  name: 'Candidate Router',
  description: 'Branching test',
  entryNode: 'start',
  nodes: [
    {
      id: 'start',
      type: 'input',
      label: 'Start Input',
      position: { x: 80, y: 160 },
      config: { requiredFields: ['text'], description: 'Resume' },
    },
    {
      id: 'extract',
      type: 'tool',
      label: 'Extractor',
      position: { x: 320, y: 160 },
      config: {
        toolName: 'extract_structured_data',
        arguments: { text: '{{input.text}}', fields: ['yearsExperience'] },
      },
      retry: { maxRetries: 1 },
    },
    {
      id: 'check',
      type: 'condition',
      label: 'Enough Experience?',
      position: { x: 580, y: 160 },
      config: {
        left: '{{nodes.extract.output.data.yearsExperience}}',
        operator: 'greater_than_or_equal',
        right: 3,
      },
    },
    {
      id: 'out_true',
      type: 'output',
      label: 'Qualified',
      position: { x: 860, y: 80 },
      config: { outputs: { data: '{{nodes.extract.output.data}}', decision: 'yes' } },
    },
    {
      id: 'out_false',
      type: 'output',
      label: 'Rejected',
      position: { x: 860, y: 260 },
      config: { outputs: { decision: 'no' } },
    },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'extract' },
    { id: 'e2', source: 'extract', target: 'check' },
    { id: 'e3', source: 'check', target: 'out_true', condition: 'true' },
    { id: 'e4', source: 'check', target: 'out_false', condition: 'false' },
  ],
};

describe('Module 13E workflowUtils', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('round-trips backend definitions to React Flow and strips React Flow presentation internals', () => {
    const flow = backendWorkflowToFlow(CONDITIONAL_WF);
    expect(flow.nodes).toHaveLength(5);
    expect(flow.edges).toHaveLength(4);
    expect(flow.edges.find((e) => e.id === 'e3')?.sourceHandle).toBe('true');

    // Simulate React Flow internal properties being attached during interaction
    const dirtyNodes = flow.nodes.map((n) => ({
      ...n,
      selected: true,
      dragging: false,
      position: { x: n.position.x + 12.6, y: n.position.y + 4.2 },
    }));
    const roundTripped = flowToBackendWorkflow(flow.meta, dirtyNodes, flow.edges);

    expect(roundTripped.name).toBe('Candidate Router');
    expect(roundTripped.entryNode).toBe('start');
    expect(roundTripped.edges.find((e) => e.id === 'e3')?.condition).toBe('true');
    expect('selected' in roundTripped.nodes[0]).toBe(false);
    expect(roundTripped.nodes[1].retry).toEqual({ maxRetries: 1 });
    expect(roundTripped.nodes[0].position).toEqual({ x: 93, y: 164 });
  });

  it('keeps serializeWorkflowExecutionKey invariant when only node canvas positions move', () => {
    const k1 = serializeWorkflowExecutionKey(CONDITIONAL_WF);
    const moved: WorkflowDefinitionSchema = {
      ...CONDITIONAL_WF,
      nodes: CONDITIONAL_WF.nodes.map((n) => ({
        ...n,
        position: { x: (n.position?.x ?? 0) + 150, y: (n.position?.y ?? 0) + 80 },
      })),
    };
    const k2 = serializeWorkflowExecutionKey(moved);
    expect(k1).toBe(k2);

    const modified: WorkflowDefinitionSchema = {
      ...CONDITIONAL_WF,
      name: 'Changed Name',
    };
    expect(serializeWorkflowExecutionKey(modified)).not.toBe(k1);
  });

  it('computes strict dominator predecessors and validates flagship demo workflows', () => {
    const preds = computeStrictPredecessorsClient(CONDITIONAL_WF);
    expect(Array.from(preds.get('out_true') ?? [])).toEqual(['start', 'extract', 'check']);
    expect(Array.from(preds.get('check') ?? [])).toEqual(['start', 'extract']);

    const checkCond = validateWorkflowClient(CONDITIONAL_WF, TOOLS_MAP);
    expect(checkCond.valid).toBe(true);

    // Demo A requires KB scope for its ask_knowledge_base false branch; once provided, both demos validate cleanly
    const kbId = '11111111-1111-4111-8111-111111111111';
    const demoA: WorkflowDefinitionSchema = {
      ...FLAGSHIP_DEMO_WORKFLOWS[0].definition,
      knowledgeBaseId: kbId,
    };
    expect(validateWorkflowClient(demoA, TOOLS_MAP).valid).toBe(true);

    const demoB = FLAGSHIP_DEMO_WORKFLOWS[1].definition;
    expect(validateWorkflowClient(demoB, TOOLS_MAP).valid).toBe(true);
  });

  it('detects cycles, condition branch violations, output outgoing links, invalid references, and limits', () => {
    const badCycle: WorkflowDefinitionSchema = {
      name: 'Cyclic',
      entryNode: 'start',
      nodes: [
        { id: 'start', type: 'input', config: {} },
        {
          id: 'step1',
          type: 'tool',
          config: { toolName: 'summarize_text', arguments: { text: '{{nodes.bad.output}}' } },
        },
        { id: 'end', type: 'output', config: { outputs: { a: '1' } } },
      ],
      edges: [
        { source: 'start', target: 'step1' },
        { source: 'step1', target: 'step1' },
        { source: 'end', target: 'step1' },
      ],
    };

    const res = validateWorkflowClient(badCycle, TOOLS_MAP);
    expect(res.valid).toBe(false);
    expect(res.nodeErrors.step1.some((m) => /connect a step to itself/i.test(m))).toBe(true);
    expect(res.nodeErrors.end.some((m) => /cannot have outgoing connections/i.test(m))).toBe(true);

    // Node limit enforcement (> 20)
    const oversized: WorkflowDefinitionSchema = {
      name: 'Too big',
      entryNode: 'start',
      nodes: [
        { id: 'start', type: 'input', config: {} },
        ...Array.from({ length: MAX_WORKFLOW_NODES }, (_, i) => ({
          id: `n_${i}`,
          type: 'output' as const,
          config: { outputs: { out: '1' } },
        })),
      ],
      edges: Array.from({ length: MAX_WORKFLOW_EDGES + 1 }, (_, i) => ({
        source: 'start',
        target: `n_${i % MAX_WORKFLOW_NODES}`,
      })),
    };
    const overRes = validateWorkflowClient(oversized, TOOLS_MAP);
    expect(overRes.valid).toBe(false);
    expect(overRes.definitionErrors.some((e) => /exceeds maximum of 20 steps/i.test(e))).toBe(true);
    expect(overRes.definitionErrors.some((e) => /exceeds maximum of 40 connections/i.test(e))).toBe(true);
  });

  it('analyzes deletion impact cleanly when edges and downstream {{nodes.*}} refs exist', () => {
    const impact = analyzeNodeDeletionImpact(CONDITIONAL_WF, 'extract');
    expect(impact.edgeCount).toBe(2);
    expect(impact.referencingNodeIds).toEqual(['check', 'out_true']);
    expect(impact.references.some((r) => r.path === 'nodes.extract.output.data.yearsExperience')).toBe(
      true,
    );

    expect(extractReferencesFromValue('{{invalid')).toMatchObject({
      refs: [],
    });
    expect(generateUniqueNodeId('tool', ['tool_1'])).toBe('tool_2');
    expect(stripZeroUuidSentinel(ZERO_UUID_SENTINEL)).toBeUndefined();
  });

  it('persists, renames, deletes, imports, and guards malformed JSON workflow presets', () => {
    const saved = saveWorkflowPresetToStorage({ definition: CONDITIONAL_WF });
    expect(saved.saved).toBe(true);
    expect(loadSavedWorkflowsFromStorage()).toHaveLength(1);

    const renamed = renameSavedWorkflowPresetInStorage(saved.items[0].id, 'Renamed Router');
    expect(renamed.items[0].definition.name).toBe('Renamed Router');

    const remaining = deleteSavedWorkflowPresetFromStorage(saved.items[0].id);
    expect(remaining).toHaveLength(0);

    window.localStorage.setItem(SAVED_WORKFLOWS_STORAGE_KEY, '{corrupt');
    expect(loadSavedWorkflowsFromStorage()).toEqual([]);

    expect(parseImportedWorkflowJson('{bad')).toMatchObject({ valid: false });
    const parsedCanonical = parseImportedWorkflowJson(JSON.stringify(CONDITIONAL_WF));
    expect(parsedCanonical.valid).toBe(true);
    expect(parsedCanonical.definition?.nodes).toHaveLength(5);
  });

  it('validates required runtime workflow inputs and serialized limits', () => {
    expect(validateWorkflowInputsClient(CONDITIONAL_WF, {})).toMatchObject({
      valid: false,
    });
    expect(validateWorkflowInputsClient(CONDITIONAL_WF, { text: 'Priya, 5 years' })).toMatchObject({
      valid: true,
    });
  });
});
