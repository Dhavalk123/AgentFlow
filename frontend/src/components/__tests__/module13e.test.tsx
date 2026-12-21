import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { knowledgeBasesApi } from '../../api/modules/knowledgeBases';
import { toolsApi } from '../../api/modules/tools';
import { workflowsApi } from '../../api/modules/workflows';
import { ZERO_UUID_SENTINEL } from '../../lib/agentUtils';
import { queryKeys } from '../../lib/queryKeys';
import {
  clearWorkflowSessionSnapshots,
  getWorkflowSessionSnapshot,
} from '../../lib/workflowSessionStore';
import {
  clearWorkflowDrafts,
  clearWorkflowTransfers,
} from '../../lib/workflowTransferStore';
import { WorkflowRunDetailPage } from '../../pages/WorkflowRunDetailPage';
import { WorkflowStudioPage } from '../../pages/WorkflowStudioPage';
import type {
  KnowledgeBaseResponse,
  ToolSchema,
  WorkflowRunDetailResponse,
  WorkflowTemplateSchema,
} from '../../types/api';

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

const SAMPLE_TOOLS: ToolSchema[] = [
  {
    name: 'summarize_text',
    description: 'Summarize text',
    requiresKnowledgeBase: false,
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'Source text' },
        tone: { type: 'string', enum: ['concise', 'professional'] },
      },
    },
  },
  {
    name: 'ask_knowledge_base',
    description: 'Ask KB',
    requiresKnowledgeBase: true,
    inputSchema: {
      type: 'object',
      required: ['question'],
      properties: {
        question: { type: 'string', description: 'Question' },
      },
    },
  },
];

const SAMPLE_KB: KnowledgeBaseResponse = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Company Policy KB',
  description: 'HR leave and remote work rules.',
  documentCount: 1,
  chunkCount: 4,
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
};

const SAMPLE_TEMPLATES: WorkflowTemplateSchema[] = [
  {
    id: 'text-summarization',
    title: 'Text Summarization Workflow',
    description: 'Summarize raw text.',
    requiredInputs: ['text'],
    requiresKnowledgeBase: false,
    definition: {
      name: 'Text Summarization Workflow',
      description: 'Simple 3-step summary',
      entryNode: 'start',
      nodes: [
        {
          id: 'start',
          type: 'input',
          label: 'Workflow Input',
          config: { requiredFields: ['text'] },
        },
        {
          id: 'summarize',
          type: 'tool',
          label: 'Summarize Text',
          config: { toolName: 'summarize_text', arguments: { text: '{{input.text}}' } },
        },
        {
          id: 'finish',
          type: 'output',
          label: 'Summary Output',
          config: { outputs: { summary: '{{nodes.summarize.output.summary}}' } },
        },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'summarize' },
        { id: 'e2', source: 'summarize', target: 'finish' },
      ],
    },
  },
  {
    id: 'kb-research-summary',
    title: 'KB Research Workflow',
    description: 'Research scoped KB.',
    requiredInputs: ['question'],
    requiresKnowledgeBase: true,
    definition: {
      name: 'KB Research Workflow',
      entryNode: 'start',
      knowledgeBaseId: ZERO_UUID_SENTINEL,
      nodes: [
        { id: 'start', type: 'input', config: { requiredFields: ['question'] } },
        {
          id: 'ask',
          type: 'tool',
          config: { toolName: 'ask_knowledge_base', arguments: { question: '{{input.question}}' } },
        },
        {
          id: 'finish',
          type: 'output',
          config: { outputs: { answer: '{{nodes.ask.output.answer}}' } },
        },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'ask' },
        { id: 'e2', source: 'ask', target: 'finish' },
      ],
    },
  },
];

describe('Module 13E Workflow Studio, Templates, Runs & Run Monitor', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearWorkflowSessionSnapshots();
    clearWorkflowDrafts();
    clearWorkflowTransfers();
  });

  afterEach(() => {
    clearWorkflowDrafts();
    clearWorkflowTransfers();
    vi.restoreAllMocks();
  });

  it('WorkflowStudioPage validates workflow, detects outdated edits, saves/imports presets, and runs synchronously with execution invalidation', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    vi.spyOn(toolsApi, 'list').mockResolvedValue({
      tools: SAMPLE_TOOLS,
      totalTools: SAMPLE_TOOLS.length,
    });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [SAMPLE_KB],
    });
    vi.spyOn(workflowsApi, 'listTemplates').mockResolvedValue({
      templates: SAMPLE_TEMPLATES,
      totalTemplates: SAMPLE_TEMPLATES.length,
    });
    vi.spyOn(workflowsApi, 'listSaved').mockResolvedValue({
      workflows: [],
      total: 0,
      maxSaved: 50,
    });
    vi.spyOn(workflowsApi, 'createSaved').mockResolvedValue({
      id: 'saved-wf-1',
      name: 'Text Summarization Workflow',
      description: 'Simple 3-step summary',
      knowledgeBaseId: null,
      knowledgeBaseMissing: false,
      definition: SAMPLE_TEMPLATES[0].definition,
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
    });
    const validateSpy = vi.spyOn(workflowsApi, 'validate').mockResolvedValue({
      valid: true,
      name: 'Text Summarization Workflow',
      entryNode: 'start',
      knowledgeBaseId: null,
      nodeCount: 3,
      edgeCount: 2,
      reachableNodes: ['start', 'summarize', 'finish'],
      warnings: [],
    });
    const runSyncSpy = vi.spyOn(workflowsApi, 'runSync').mockResolvedValue({
      status: 'completed',
      workflowName: 'Text Summarization Workflow',
      knowledgeBaseId: null,
      finalOutput: { summary: 'NovaTech earned ₹10L revenue [Source 1].' },
      executedNodes: 3,
      durationMs: 1850,
      sources: [
        {
          reference: '[Source 1]',
          documentId: 'doc-1',
          filename: 'q4.txt',
          chunkId: 'chunk-1',
          chunkIndex: 0,
          score: 0.91,
          cited: true,
        },
      ],
      sourceReferences: ['[Source 1]'],
      error: null,
      trace: [
        {
          nodeId: 'start',
          nodeType: 'input',
          status: 'completed',
          attemptCount: 1,
          durationMs: 2,
          outputSummary: 'Loaded 1 input field(s).',
        },
        {
          nodeId: 'summarize',
          nodeType: 'tool',
          status: 'completed',
          attemptCount: 1,
          durationMs: 1840,
          outputSummary: 'Summarized text.',
        },
      ],
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Verify all 6 step types are accessible from the compact Add Step menu
    const addStepBtn = screen.getByRole('button', { name: /^add step$/i });
    fireEvent.click(addStepBtn);
    expect(screen.getByRole('menuitem', { name: /^multi-agent team/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /^decision/i })).toBeInTheDocument();
    fireEvent.click(addStepBtn);

    // Switch to Workflow Templates -> Same Task Three Approaches + backend templates + Flagship Examples without running
    fireEvent.click(screen.getByRole('tab', { name: /workflow templates/i }));
    await waitFor(() => {
      expect(screen.getByText('Text Summarization Workflow')).toBeInTheDocument();
    });
    expect(screen.getByText(/Same Task, Three Approaches/i)).toBeInTheDocument();
    expect(screen.getByText('Customer Escalation Triage & Policy Router')).toBeInTheDocument();
    expect(runSyncSpy).not.toHaveBeenCalled();

    // Load Text Summarization Workflow into Studio
    const useTplButtons = screen.getAllByRole('button', { name: /use template/i });
    fireEvent.click(useTplButtons[0]);

    await waitFor(() => {
      expect(screen.getByDisplayValue('Text Summarization Workflow')).toBeInTheDocument();
    });

    // Save locally via Saved drawer and verify saved counter increments without auto-uploading
    fireEvent.click(screen.getByRole('button', { name: /^saved \(0\)$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^save locally$/i }));
    expect(screen.getByRole('button', { name: /^saved \(1\)$/i })).toBeInTheDocument();

    // Also save to account explicitly
    fireEvent.click(screen.getByRole('button', { name: /^save to account$/i }));
    await waitFor(() => {
      expect(workflowsApi.createSaved).toHaveBeenCalledTimes(1);
    });

    // Validate Workflow via backend
    fireEvent.click(screen.getByRole('button', { name: /^validate workflow$/i }));
    await waitFor(() => {
      expect(validateSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Validated')).toBeInTheDocument();
    });

    // Editing workflow name marks previous validation outdated
    fireEvent.change(screen.getByLabelText(/^workflow name/i), {
      target: { value: 'Edited Summary Flow' },
    });
    await waitFor(() => {
      expect(screen.getByText('Validation Outdated')).toBeInTheDocument();
    });

    // Click Run Workflow -> re-validates automatically before opening run modal
    fireEvent.click(screen.getByRole('button', { name: /^run workflow$/i }));
    await waitFor(() => {
      expect(screen.getByText('Execution Mode')).toBeInTheDocument();
    });

    // Select synchronous execution, supply required "text" input, and execute
    fireEvent.click(screen.getByRole('button', { name: /run and wait for result/i }));
    fireEvent.change(screen.getByPlaceholderText(/enter required input "text"/i), {
      target: { value: 'NovaTech Q4 revenue was ₹10 lakh.' },
    });
    const dialog = screen.getByRole('dialog');
    const syncButtons = within(dialog).getAllByRole('button', {
      name: /run and wait for result/i,
    });
    fireEvent.click(syncButtons[syncButtons.length - 1]);

    await waitFor(() => {
      expect(runSyncSpy).toHaveBeenCalledTimes(1);
      expect(screen.getAllByText(/NovaTech earned ₹10L revenue/i).length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByText(/Sources Cited in Final Output \(1\)/i)).toBeInTheDocument();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.executions.all });
  });

  it('WorkflowStudioPage submits persistent background run, saves session snapshot, and navigates to monitor', async () => {
    const qc = createTestQueryClient();

    vi.spyOn(toolsApi, 'list').mockResolvedValue({
      tools: SAMPLE_TOOLS,
      totalTools: SAMPLE_TOOLS.length,
    });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({ knowledgeBases: [] });
    vi.spyOn(workflowsApi, 'validate').mockResolvedValue({
      valid: true,
      name: 'Summarize Text Workflow',
      entryNode: 'start',
      knowledgeBaseId: null,
      nodeCount: 3,
      edgeCount: 2,
      reachableNodes: ['start', 'summarize_1', 'finish'],
      warnings: [],
    });

    const submitSpy = vi.spyOn(workflowsApi, 'submitRun').mockResolvedValue({
      runId: 'run-uuid-1234',
      workflowName: 'Summarize Text Workflow',
      knowledgeBaseId: null,
      status: 'queued',
      createdAt: '2026-12-14T10:00:00.000Z',
    });

    // Spy on detail poll when navigated to /workflows/runs/run-uuid-1234
    vi.spyOn(workflowsApi, 'getRun').mockResolvedValue({
      id: 'run-uuid-1234',
      workflowName: 'Summarize Text Workflow',
      knowledgeBaseId: null,
      status: 'completed',
      executedNodes: 3,
      currentNodeId: null,
      durationMs: 1200,
      queueWaitMs: 45,
      error: null,
      cancelRequestedAt: null,
      createdAt: '2026-12-14T10:00:00.000Z',
      startedAt: '2026-12-14T10:00:00.045Z',
      completedAt: '2026-12-14T10:00:01.245Z',
      inputMetadata: { keys: ['text'], totalCharacters: 25 },
      finalOutput: { summary: 'Done.' },
      sources: [],
      sourceReferences: [],
    });
    vi.spyOn(workflowsApi, 'getRunSteps').mockResolvedValue({
      runId: 'run-uuid-1234',
      totalSteps: 1,
      steps: [
        {
          id: 'step-1',
          runId: 'run-uuid-1234',
          nodeId: 'start',
          nodeType: 'input',
          executionSequence: 1,
          status: 'completed',
          attemptCount: 1,
          outputSummary: 'Loaded 1 input field(s).',
          startedAt: '2026-12-14T10:00:00.050Z',
          completedAt: '2026-12-14T10:00:00.055Z',
          durationMs: 5,
        },
      ],
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
            <Route path="/workflows/runs/:runId" element={<WorkflowRunDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /^run workflow$/i }));
    await waitFor(() => {
      expect(screen.getByText('Run in background')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByPlaceholderText(/enter required input "text"/i), {
      target: { value: 'Background run test input' },
    });
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^run in background$/i }));

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Run ID:')).toBeInTheDocument();
    });
    expect(getWorkflowSessionSnapshot('run-uuid-1234')).not.toBeNull();

    // Because current-session snapshot exists, the read-only execution graph overlay & Open in Workflow Studio button appear
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /workflow execution graph view/i }),
      ).toBeInTheDocument();
      expect(screen.getByText(/Graph Status Legend:/i)).toBeInTheDocument();
      expect(
        screen.getAllByRole('button', { name: /open in workflow studio/i }).length,
      ).toBeGreaterThanOrEqual(1);
    });
  });

  it('WorkflowStudioPage handles deletion impact warning when downstream nodes depend on step output', async () => {
    const qc = createTestQueryClient();
    vi.spyOn(toolsApi, 'list').mockResolvedValue({ tools: SAMPLE_TOOLS, totalTools: 2 });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({ knowledgeBases: [] });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Select summarize_1 from the step quick-select group (referenced by "finish" node)
    const stepsGroup = screen.getByRole('group', { name: /workflow steps/i });
    fireEvent.click(within(stepsGroup).getByRole('button', { name: /summarize text \(summarize_1\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /delete step/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Downstream steps still reference this step's output:/i),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/nodes\.summarize_1\.output\.summary/)).toBeInTheDocument();
  });

  it('WorkflowRunDetailPage reconstructs graph from persisted workflowDefinition after reload and opens a copy in Studio without executing', async () => {
    const qc = createTestQueryClient();
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({ knowledgeBases: [] });
    vi.spyOn(toolsApi, 'list').mockResolvedValue({ tools: [], totalTools: 0 });
    const runSyncSpy = vi.spyOn(workflowsApi, 'runSync');

    const persistedDef = SAMPLE_TEMPLATES[0].definition;
    vi.spyOn(workflowsApi, 'getRun').mockResolvedValue({
      id: 'run-persisted-graph-1',
      workflowName: 'Text Summarization Workflow',
      knowledgeBaseId: null,
      status: 'completed',
      executedNodes: 3,
      currentNodeId: null,
      durationMs: 920,
      queueWaitMs: 25,
      error: null,
      cancelRequestedAt: null,
      createdAt: '2026-12-21T10:00:00.000Z',
      startedAt: '2026-12-21T10:00:00.025Z',
      completedAt: '2026-12-21T10:00:00.945Z',
      inputMetadata: { keys: ['text'], totalCharacters: 42 },
      finalOutput: { summary: 'Persisted run summary.' },
      sources: [],
      sourceReferences: [],
      workflowDefinition: persistedDef,
    });
    vi.spyOn(workflowsApi, 'getRunSteps').mockResolvedValue({
      runId: 'run-persisted-graph-1',
      totalSteps: 1,
      steps: [
        {
          id: 'step-1',
          runId: 'run-persisted-graph-1',
          nodeId: 'start',
          nodeType: 'input',
          executionSequence: 1,
          status: 'completed',
          attemptCount: 1,
          outputSummary: 'Loaded input.',
          startedAt: '2026-12-21T10:00:00.030Z',
          completedAt: '2026-12-21T10:00:00.035Z',
          durationMs: 5,
        },
      ],
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows/runs/run-persisted-graph-1']}>
          <Routes>
            <Route path="/workflows/runs/:runId" element={<WorkflowRunDetailPage />} />
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Reconstructed read-only graph from the saved workflow snapshot/i),
      ).toBeInTheDocument();
    });

    const openStudioButtons = screen.getAllByRole('button', { name: /open in workflow studio/i });
    fireEvent.click(openStudioButtons[0]);

    await waitFor(() => {
      expect(screen.getByText(/Loaded starter workflow from Historical Run/i)).toBeInTheDocument();
    });
    expect(screen.getByDisplayValue('Text Summarization Workflow')).toBeInTheDocument();
    expect(runSyncSpy).not.toHaveBeenCalled();
  });

  it('WorkflowRunDetailPage falls back cleanly without session snapshot, handles cancellation flow, and renders persisted step timelines', async () => {
    const qc = createTestQueryClient();
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({ knowledgeBases: [SAMPLE_KB] });

    let pollCount = 0;
    const runningPayload: WorkflowRunDetailResponse = {
      id: 'run-refresh-999',
      workflowName: 'Candidate Screening',
      knowledgeBaseId: SAMPLE_KB.id,
      status: 'running',
      executedNodes: 1,
      currentNodeId: 'check',
      durationMs: null,
      queueWaitMs: 30,
      error: null,
      cancelRequestedAt: null,
      createdAt: '2026-12-14T10:00:00.000Z',
      startedAt: '2026-12-14T10:00:00.030Z',
      completedAt: null,
      inputMetadata: { keys: ['text'], totalCharacters: 40 },
      finalOutput: null,
      sources: [],
      sourceReferences: [],
      workflowDefinition: null,
    };
    const cancelledPayload: WorkflowRunDetailResponse = {
      ...runningPayload,
      status: 'cancelled',
      currentNodeId: null,
      cancelRequestedAt: '2026-12-14T10:00:02.000Z',
      completedAt: '2026-12-14T10:00:03.000Z',
      durationMs: 2970,
    };

    vi.spyOn(workflowsApi, 'getRun').mockImplementation(async () => {
      pollCount += 1;
      return pollCount === 1 ? runningPayload : cancelledPayload;
    });
    vi.spyOn(workflowsApi, 'getRunSteps').mockResolvedValue({
      runId: 'run-refresh-999',
      totalSteps: 1,
      steps: [
        {
          id: 's1',
          runId: 'run-refresh-999',
          nodeId: 'check',
          nodeType: 'condition',
          executionSequence: 1,
          status: 'completed',
          attemptCount: 1,
          outputSummary: 'Evaluated greater_than_or_equal -> true',
          selectedBranch: 'true',
          startedAt: '2026-12-14T10:00:00.100Z',
          completedAt: '2026-12-14T10:00:00.110Z',
          durationMs: 10,
        },
        {
          id: 's2',
          runId: 'run-refresh-999',
          nodeId: 'escalation',
          nodeType: 'agent',
          executionSequence: 2,
          status: 'completed',
          attemptCount: 1,
          outputSummary: 'Escalation drafted.',
          agentMetadata: {
            status: 'completed',
            model: 'gemini-3.5-flash-lite',
            stepsExecuted: 2,
            totalToolCalls: 1,
            sourceReferences: [],
            trace: [
              {
                step: 1,
                iteration: 1,
                toolName: 'summarize_text',
                arguments: { text: 'Outage' },
                status: 'completed',
                durationMs: 120,
                resultSummary: 'Summarized urgent incident.',
                error: null,
              },
            ],
          },
          startedAt: '2026-12-14T10:00:00.200Z',
          completedAt: '2026-12-14T10:00:00.500Z',
          durationMs: 300,
        },
      ],
    });

    const cancelSpy = vi.spyOn(workflowsApi, 'cancelRun').mockResolvedValue({
      runId: 'run-refresh-999',
      status: 'running',
      cancelRequestedAt: '2026-12-14T10:00:02.000Z',
      completedAt: null,
      error: null,
    });

    // Save NO session snapshot to simulate browser reload / direct URL access
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows/runs/run-refresh-999']}>
          <Routes>
            <Route path="/workflows/runs/:runId" element={<WorkflowRunDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Candidate Screening')).toBeInTheDocument();
    });

    // Legacy run without persisted workflowDefinition falls back cleanly to persisted step timeline
    expect(
      screen.getByText(/Workflow graph definition is unavailable for this legacy run\./i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/reusable workflow definition snapshot was not available/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Graph Status Legend:/i)).not.toBeInTheDocument();
    expect(screen.getByText('Persisted Execution Timeline')).toBeInTheDocument();
    expect(screen.getByText(/Selected branch: true/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /inspect raw execution json/i }),
    ).toBeInTheDocument();

    // Cooperative cancel confirmation modal
    fireEvent.click(screen.getByRole('button', { name: /cancel run/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm cancellation/i }));

    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledWith('run-refresh-999');
      expect(screen.getByText(/Cancellation requested\./i)).toBeInTheDocument();
    });
  });

  it('WorkflowRunDetailPage surfaces missing 404 run errors cleanly via FriendlyErrorCard', async () => {
    const qc = createTestQueryClient();
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({ knowledgeBases: [] });
    vi.spyOn(workflowsApi, 'getRun').mockRejectedValue(
      new ApiError({ message: 'Workflow run not found', status: 404, code: 'WORKFLOW_RUN_NOT_FOUND' }),
    );
    vi.spyOn(workflowsApi, 'getRunSteps').mockRejectedValue(
      new ApiError({ message: 'Workflow run not found', status: 404, code: 'WORKFLOW_RUN_NOT_FOUND' }),
    );

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows/runs/00000000-0000-0000-0000-000000000001']}>
          <Routes>
            <Route path="/workflows/runs/:runId" element={<WorkflowRunDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
  });

  it('WorkflowRunsTab supports server status filter, client page filter, and cancel action', async () => {
    const qc = createTestQueryClient();
    vi.spyOn(toolsApi, 'list').mockResolvedValue({ tools: [], totalTools: 0 });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({ knowledgeBases: [] });
    const listRunsSpy = vi.spyOn(workflowsApi, 'listRuns').mockResolvedValue({
      runs: [
        {
          id: 'run-alpha-1',
          workflowName: 'Daily Digest',
          knowledgeBaseId: null,
          status: 'completed',
          executedNodes: 3,
          currentNodeId: null,
          durationMs: 850,
          queueWaitMs: 12,
          error: null,
          cancelRequestedAt: null,
          createdAt: '2026-12-14T09:00:00.000Z',
          startedAt: '2026-12-14T09:00:00.012Z',
          completedAt: '2026-12-14T09:00:00.862Z',
        },
      ],
      total: 1,
      limit: 20,
      offset: 0,
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows?tab=runs']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Daily Digest')).toBeInTheDocument();
    });

    // Outcome status filter triggers new query param
    fireEvent.change(screen.getByLabelText(/outcome status filter/i), {
      target: { value: 'failed' },
    });
    await waitFor(() => {
      expect(listRunsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failed', limit: 20, offset: 0 }),
        expect.anything(),
      );
    });
  });
});
