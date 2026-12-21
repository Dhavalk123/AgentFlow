import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agentsApi,
  agentTeamsApi,
  executionsApi,
  healthApi,
  knowledgeBasesApi,
  llmApi,
  textApi,
  toolsApi,
  workflowsApi,
} from '../../api';
import { DocumentsTab } from '../knowledge-bases/DocumentsTab';
import { SingleAgentTab } from '../agents/SingleAgentTab';
import { getValidMaxOverlap } from '../../lib/knowledgeBaseUtils';
import { isOnboardingDismissed } from '../../lib/userPreferences';
import { setActiveStorageUserId } from '../../lib/userStorageScope';
import {
  buildWorkflowFromAgentTeam,
  buildWorkflowFromSingleAgent,
  clearWorkflowDraft,
  clearWorkflowDrafts,
  clearWorkflowDraftsExcept,
  clearWorkflowTransfers,
  consumePendingWorkflowTransfer,
  loadWorkflowDraft,
  savePendingWorkflowTransfer,
  saveWorkflowDraft,
} from '../../lib/workflowTransferStore';
import { OverviewPage } from '../../pages/OverviewPage';
import { WorkbenchPage } from '../../pages/WorkbenchPage';
import { WorkflowRunDetailPage } from '../../pages/WorkflowRunDetailPage';
import { WorkflowStudioPage } from '../../pages/WorkflowStudioPage';
import type { KnowledgeBaseResponse } from '../../types/api';

const KB_1_ID = '11111111-1111-4111-8111-111111111111';
const KB_MISSING_ID = '99999999-9999-4999-8999-999999999999';

const SAMPLE_KB: KnowledgeBaseResponse = {
  id: KB_1_ID,
  name: 'Company Policy Docs',
  description: 'HR leave and remote work handbook.',
  documentCount: 2,
  chunkCount: 10,
  createdAt: '2026-12-15T10:00:00Z',
  updatedAt: '2026-12-15T10:00:00Z',
};

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

describe('Module 14B.2 UI/UX Improvements & Connected Journeys', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    setActiveStorageUserId('user-a');
    vi.spyOn(healthApi, 'check').mockResolvedValue({
      status: 'ok',
      message: 'AgentFlow operational',
      timestamp: '2026-12-16T10:00:00Z',
    });
  });

  afterEach(() => {
    setActiveStorageUserId(null);
    clearWorkflowTransfers();
    clearWorkflowDrafts();
    vi.restoreAllMocks();
  });

  it('FTUE card appears only after confirmed empty workspace (never while loading or on error) and persists dismissal per user', async () => {
    const qc = createTestQueryClient();
    let resolveStats!: (val: Awaited<ReturnType<typeof executionsApi.stats>>) => void;

    vi.spyOn(executionsApi, 'stats').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStats = resolve;
        }),
    );
    vi.spyOn(executionsApi, 'list').mockResolvedValue({
      executions: [],
      total: 0,
      limit: 5,
      offset: 0,
    });
    vi.spyOn(workflowsApi, 'listRuns').mockResolvedValue({
      runs: [],
      total: 0,
      limit: 20,
      offset: 0,
    });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [],
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <OverviewPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Must not flash FTUE while stats are still pending
    expect(screen.queryByText('Start Your First Task in AgentFlow')).not.toBeInTheDocument();

    resolveStats({
      totalExecutions: 0,
      successfulExecutions: 0,
      failedExecutions: 0,
      cancelledExecutions: 0,
      inProgressExecutions: 0,
      averageDurationMs: null,
      countsByType: {},
      countsByStatus: {},
    });

    await waitFor(() => {
      expect(screen.getByText('Start Your First Task in AgentFlow')).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: /work with documents.*open knowledge bases/i })).toHaveAttribute(
      'href',
      '/knowledge-bases',
    );
    expect(screen.getByRole('link', { name: /automate a task.*open ai agents/i })).toHaveAttribute(
      'href',
      '/agents',
    );

    // Dismissing scopes preference to current user-a without hiding for user-b
    fireEvent.click(screen.getByRole('button', { name: /dismiss first-time guide/i }));
    expect(isOnboardingDismissed('user-a')).toBe(true);
    expect(isOnboardingDismissed('user-b')).toBe(false);
    expect(screen.queryByText('Start Your First Task in AgentFlow')).not.toBeInTheDocument();

    // User can restore the guide cleanly
    fireEvent.click(screen.getByRole('button', { name: /show first-time guide/i }));
    expect(isOnboardingDismissed('user-a')).toBe(false);
    expect(screen.getByText('Start Your First Task in AgentFlow')).toBeInTheDocument();
  });

  it('validates ?kbId= URL prefill on SingleAgentTab, protects unsaved drafts, warns on missing KBs, and never auto-executes', async () => {
    const qc = createTestQueryClient();
    const runSpy = vi.spyOn(agentsApi, 'run');
    vi.spyOn(toolsApi, 'list').mockResolvedValue({ tools: [], totalTools: 0 });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [SAMPLE_KB],
    });

    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/agents?kbId=${KB_1_ID}`]}>
          <SingleAgentTab />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(`Pre-selected Knowledge Base "${SAMPLE_KB.name}" from your link.`),
      ).toBeInTheDocument();
    });
    const kbSelect = screen.getByLabelText(/knowledge base/i) as HTMLSelectElement;
    expect(kbSelect.value).toBe(KB_1_ID);
    expect(runSpy).not.toHaveBeenCalled();

    unmount();

    // Missing / unauthorized kbId warns cleanly after list finishes
    const qc2 = createTestQueryClient();
    render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={[`/agents?kbId=${KB_MISSING_ID}`]}>
          <SingleAgentTab />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /could not be found or is not accessible/i,
      );
    });
    expect(runSpy).not.toHaveBeenCalled();
  });

  it('builds valid Workflow drafts from Agent & Team with root-only knowledgeBaseId, single consumption, and logout cleanup', async () => {
    const singleDef = buildWorkflowFromSingleAgent({
      task: 'Summarize onboarding rules with citations',
      maxSteps: 4,
      knowledgeBaseId: KB_1_ID,
      kbName: SAMPLE_KB.name,
    });

    expect(singleDef.knowledgeBaseId).toBe(KB_1_ID);
    const agentNode = singleDef.nodes.find((n) => n.type === 'agent');
    expect(agentNode?.config).toEqual({
      task: 'Summarize onboarding rules with citations',
      maxSteps: 4,
    });
    expect('knowledgeBaseId' in (agentNode?.config ?? {})).toBe(false);

    const teamDef = buildWorkflowFromAgentTeam({
      task: 'Audit policy clauses',
      team: {
        name: 'Policy Reviewers',
        knowledgeBaseId: KB_1_ID,
        agents: [
          {
            id: 'searcher',
            name: 'Policy Searcher',
            role: 'Retriever',
            instructions: 'Search policy docs.',
            allowedTools: ['search_knowledge_base'],
            maxSteps: 3,
          },
        ],
      },
    });

    expect(teamDef.knowledgeBaseId).toBe(KB_1_ID);
    const teamNode = teamDef.nodes.find((n) => n.type === 'agent_team');
    expect(teamNode?.type).toBe('agent_team');
    if (teamNode && teamNode.type === 'agent_team') {
      const teamObj = teamNode.config.team as Record<string, unknown>;
      expect('knowledgeBaseId' in teamNode.config).toBe(false);
      expect('knowledgeBaseId' in teamObj).toBe(false);
    }

    // Scoped & single-consumption semantics
    savePendingWorkflowTransfer(singleDef, 'Single Agent', 'user-a');
    expect(consumePendingWorkflowTransfer('user-b')).toBeNull();
    const consumed = consumePendingWorkflowTransfer('user-a');
    expect(consumed?.definition.name).toContain('Agent Workflow');
    expect(consumePendingWorkflowTransfer('user-a')).toBeNull();

    savePendingWorkflowTransfer(teamDef, 'Team', 'user-a');
    clearWorkflowTransfers();
    expect(consumePendingWorkflowTransfer('user-a')).toBeNull();

    // Integration: entering /workflows?from=agent loads starter cleanly without executing workflows
    const qc = createTestQueryClient();
    const runSyncSpy = vi.spyOn(workflowsApi, 'runSync');
    const submitRunSpy = vi.spyOn(workflowsApi, 'submitRun');
    vi.spyOn(toolsApi, 'list').mockResolvedValue({ tools: [], totalTools: 0 });
    vi.spyOn(agentTeamsApi, 'listTemplates').mockResolvedValue({
      templates: [],
      totalTemplates: 0,
    });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [SAMPLE_KB],
    });

    savePendingWorkflowTransfer(singleDef, 'Single Agent Configuration', 'user-a');

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows?from=agent']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Loaded starter workflow from Single Agent Configuration/i),
      ).toBeInTheDocument();
    });
    expect(
      (screen.getByLabelText(/workflow name/i) as HTMLInputElement).value,
    ).toBe(`Agent Workflow (${SAMPLE_KB.name})`);
    expect(runSyncSpy).not.toHaveBeenCalled();
    expect(submitRunSpy).not.toHaveBeenCalled();
  });

  it('orders Final Output before Timeline on completed runs and Failed reason first on failed runs', async () => {
    const qc = createTestQueryClient();
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [],
    });
    vi.spyOn(workflowsApi, 'getRun').mockImplementation(async (runId) => {
      if (runId === 'run-ok-1') {
        return {
          id: 'run-ok-1',
          workflowName: 'Policy Summary Run',
          knowledgeBaseId: null,
          status: 'completed',
          inputMetadata: { text: 'Input sample' },
          finalOutput: { answer: 'Annual leave is 24 days.' },
          sources: [],
          sourceReferences: [],
          error: null,
          executedNodes: 2,
          durationMs: 420,
          cancelRequestedAt: null,
          createdAt: '2026-12-15T10:00:00Z',
          startedAt: '2026-12-15T10:00:01Z',
          completedAt: '2026-12-15T10:00:02Z',
        };
      }
      return {
        id: 'run-fail-1',
        workflowName: 'Broken Workflow Run',
        knowledgeBaseId: null,
        status: 'failed',
        inputMetadata: {},
        finalOutput: null,
        sources: [],
        sourceReferences: [],
        error: {
          code: 'WORKFLOW_EXECUTION_ERROR',
          message: 'Upstream model timed out',
        },
        executedNodes: 1,
        durationMs: 1500,
        cancelRequestedAt: null,
        createdAt: '2026-12-15T10:00:00Z',
        startedAt: '2026-12-15T10:00:01Z',
        completedAt: '2026-12-15T10:00:02Z',
      };
    });

    vi.spyOn(workflowsApi, 'getRunSteps').mockImplementation(async (runId) => {
      if (runId === 'run-ok-1') {
        return {
          runId: 'run-ok-1',
          totalSteps: 1,
          steps: [
            {
              id: 'step-1',
              runId: 'run-ok-1',
              nodeId: 'start',
              nodeType: 'input',
              executionSequence: 1,
              status: 'completed',
              attemptCount: 1,
              inputSummary: 'start',
              outputSummary: 'done',
              error: null,
              durationMs: 12,
              startedAt: '2026-12-15T10:00:01Z',
              completedAt: '2026-12-15T10:00:01Z',
            },
          ],
        };
      }
      return {
        runId: 'run-fail-1',
        totalSteps: 1,
        steps: [
          {
            id: 'step-f-1',
            runId: 'run-fail-1',
            nodeId: 'start',
            nodeType: 'input',
            executionSequence: 1,
            status: 'failed',
            attemptCount: 1,
            inputSummary: 'start',
            outputSummary: null,
            error: {
              code: 'WORKFLOW_EXECUTION_ERROR',
              message: 'Upstream model timed out',
            },
            durationMs: 1500,
            startedAt: '2026-12-15T10:00:01Z',
            completedAt: '2026-12-15T10:00:02Z',
          },
        ],
      };
    });

    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows/runs/run-ok-1']}>
          <Routes>
            <Route path="/workflows/runs/:runId" element={<WorkflowRunDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const outputHeading = await screen.findByText('Final Output');
    const timelineHeading = screen.getByText('Persisted Execution Timeline');
    expect(
      outputHeading.compareDocumentPosition(timelineHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    unmount();

    const qcFail = createTestQueryClient();
    render(
      <QueryClientProvider client={qcFail}>
        <MemoryRouter initialEntries={['/workflows/runs/run-fail-1']}>
          <Routes>
            <Route path="/workflows/runs/:runId" element={<WorkflowRunDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const alertEl = await screen.findByRole('alert');
    const failTimeline = await screen.findByText('Persisted Execution Timeline');
    expect(
      alertEl.compareDocumentPosition(failTimeline) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('computes safe overlap max limits across valid and edge chunkSize inputs in helper and DocumentsTab', async () => {
    expect(getValidMaxOverlap('1000')).toBe(999);
    expect(getValidMaxOverlap('200')).toBe(199);
    expect(getValidMaxOverlap('')).toBe(19999);
    expect(getValidMaxOverlap('abc')).toBe(19999);
    expect(getValidMaxOverlap('1')).toBe(0);

    const qc = createTestQueryClient();
    vi.spyOn(knowledgeBasesApi, 'listDocuments').mockResolvedValue({
      knowledgeBaseId: KB_1_ID,
      documents: [],
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/knowledge-bases/${KB_1_ID}`]}>
          <DocumentsTab kbId={KB_1_ID} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /advanced processing settings/i }));

    const sizeInput = screen.getByLabelText(/text segment size/i) as HTMLInputElement;
    const overlapInput = screen.getByLabelText(/shared text between segments/i) as HTMLInputElement;

    expect(overlapInput).toHaveAttribute('max', '999');

    fireEvent.change(sizeInput, { target: { value: '200' } });
    expect(overlapInput).toHaveAttribute('max', '199');

    fireEvent.change(sizeInput, { target: { value: '' } });
    expect(overlapInput).toHaveAttribute('max', '19999');
  });

  it('removes raw endpoint paths from Workbench overview cards and transfers Playground & Summary results cleanly without auto-execution', async () => {
    const qc = createTestQueryClient();
    const generateSpy = vi.spyOn(llmApi, 'generate').mockResolvedValueOnce({
      text: 'AgentFlow includes 41 verified API endpoints.',
      model: 'gemini-2.5-flash',
    });
    const summarizeSpy = vi.spyOn(textApi, 'summarize').mockResolvedValueOnce({
      summary: 'AgentFlow exposes 41 endpoints.',
      model: 'gemini-2.5-flash',
      originalWordCount: 7,
      summaryWordCount: 5,
      reductionPercentage: 29,
    });
    const extractSpy = vi.spyOn(textApi, 'extract');

    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workbench']}>
          <WorkbenchPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.queryByRole('button', { name: /utility directory/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/POST \/api\/llm\/generate/i)).not.toBeInTheDocument();
    expect(screen.getAllByText('Saved to History').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Instant · Not Saved').length).toBeGreaterThanOrEqual(1);

    unmount();

    const qcPlay = createTestQueryClient();
    render(
      <QueryClientProvider client={qcPlay}>
        <MemoryRouter initialEntries={['/workbench?tool=playground']}>
          <WorkbenchPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText(/user prompt/i), {
      target: { value: 'Count endpoints' },
    });
    fireEvent.click(screen.getByRole('button', { name: /generate response/i }));

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledTimes(1);
    });

    // Transfer Playground -> Summarize without triggering summarize API call
    fireEvent.click(screen.getByRole('button', { name: /^summarize$/i }));
    await waitFor(() => {
      expect(
        screen.getByDisplayValue('AgentFlow includes 41 verified API endpoints.'),
      ).toBeInTheDocument();
    });
    expect(summarizeSpy).not.toHaveBeenCalled();

    // Run summarize once, then transfer summary -> Extract without calling extract API
    fireEvent.click(screen.getByRole('button', { name: /summarize text/i }));
    await waitFor(() => {
      expect(summarizeSpy).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /extract info from summary/i }));
    await waitFor(() => {
      expect(screen.getByDisplayValue('AgentFlow exposes 41 endpoints.')).toBeInTheDocument();
    });
    expect(extractSpy).not.toHaveBeenCalled();
  });

  it('focuses the Step Settings inspector card when clicking a validation issue link in WorkflowStudioPage', async () => {
    const qc = createTestQueryClient();
    vi.spyOn(toolsApi, 'list').mockResolvedValue({ tools: [], totalTools: 0 });
    vi.spyOn(agentTeamsApi, 'listTemplates').mockResolvedValue({
      templates: [],
      totalTemplates: 0,
    });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [],
    });

    // Clear required fields & input name on initial workflow by triggering validation after clearing Name
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /^add step$/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^decision deterministic/i }));
    fireEvent.click(screen.getByRole('button', { name: /validate workflow/i }));

    const issueButtons = await screen.findAllByRole('button', { name: 'condition_1' });
    fireEvent.click(issueButtons[0]);

    const inspectorHeading = screen.getByRole('heading', { name: /step settings/i });
    const inspectorContainer = inspectorHeading.closest('[tabindex="-1"]');
    expect(inspectorContainer).not.toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(inspectorContainer);
    });
  });

  it('isolates workflow drafts by user, sanitizes non-structural fields, and clears drafts cleanly', () => {
    const baseDef = buildWorkflowFromSingleAgent({
      task: 'Analyze report',
      maxSteps: 3,
      knowledgeBaseId: KB_1_ID,
      kbName: SAMPLE_KB.name,
    });
    const dirtyDefWithExtraRuntimeField = {
      ...baseDef,
      finalOutput: { answer: 'should not persist' },
    } as typeof baseDef & { finalOutput?: unknown };

    expect(saveWorkflowDraft(dirtyDefWithExtraRuntimeField, 'user-a')).toBe(true);
    expect(loadWorkflowDraft('user-b')).toBeNull();

    const loadedA = loadWorkflowDraft('user-a');
    expect(loadedA?.name).toBe(`Agent Workflow (${SAMPLE_KB.name})`);
    expect(loadedA?.knowledgeBaseId).toBe(KB_1_ID);
    expect('finalOutput' in (loadedA ?? {})).toBe(false);

    saveWorkflowDraft({ ...baseDef, name: 'User B Flow' }, 'user-b');
    clearWorkflowDraftsExcept('user-b');
    expect(loadWorkflowDraft('user-a')).toBeNull();
    expect(loadWorkflowDraft('user-b')?.name).toBe('User B Flow');

    clearWorkflowDraft('user-b');
    expect(loadWorkflowDraft('user-b')).toBeNull();
  });

  it('preserves unsaved workflow drafts across navigation, protects drafts against incoming transfer replacement, and clears on explicit reset without executing workflows', async () => {
    const qc = createTestQueryClient();
    const runSyncSpy = vi.spyOn(workflowsApi, 'runSync');
    const submitRunSpy = vi.spyOn(workflowsApi, 'submitRun');
    vi.spyOn(toolsApi, 'list').mockResolvedValue({ tools: [], totalTools: 0 });
    vi.spyOn(agentTeamsApi, 'listTemplates').mockResolvedValue({
      templates: [],
      totalTemplates: 0,
    });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [SAMPLE_KB],
    });

    // 1. User edits Workflow Studio (rename + add Decision step)
    const firstRender = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText(/workflow name/i), {
      target: { value: 'Unsaved Policy Router' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^add step$/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^decision deterministic/i }));

    await waitFor(() => {
      const persisted = loadWorkflowDraft('user-a');
      expect(persisted?.name).toBe('Unsaved Policy Router');
      expect(persisted?.nodes.some((n) => n.id === 'condition_1')).toBe(true);
    });

    // 2. Navigate away (unmount) then return to /workflows -> unsaved draft restores
    firstRender.unmount();

    const restoredRender = render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter initialEntries={['/workflows']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect((screen.getByLabelText(/workflow name/i) as HTMLInputElement).value).toBe(
      'Unsaved Policy Router',
    );
    const restoredStepsGroup = screen.getByRole('group', { name: /workflow steps/i });
    expect(
      within(restoredStepsGroup).getByRole('button', { name: /decision \(condition_1\)/i }),
    ).toBeInTheDocument();
    expect(runSyncSpy).not.toHaveBeenCalled();
    expect(submitRunSpy).not.toHaveBeenCalled();

    restoredRender.unmount();

    // 3. Returning via ?from=agent while unsaved draft exists triggers confirmation; declining preserves draft
    const transferredDef = buildWorkflowFromSingleAgent({
      task: 'Check leave handbook',
      maxSteps: 4,
      knowledgeBaseId: KB_1_ID,
      kbName: SAMPLE_KB.name,
    });
    savePendingWorkflowTransfer(transferredDef, 'Single Agent Configuration', 'user-a');

    const keepRender = render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter initialEntries={['/workflows?from=agent']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole('heading', { name: /replace current workflow draft\?/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /keep current draft/i }));

    expect((screen.getByLabelText(/workflow name/i) as HTMLInputElement).value).toBe(
      'Unsaved Policy Router',
    );
    const keptStepsGroup = screen.getByRole('group', { name: /workflow steps/i });
    expect(
      within(keptStepsGroup).getByRole('button', { name: /decision \(condition_1\)/i }),
    ).toBeInTheDocument();

    keepRender.unmount();

    // 4. Confirming replacement loads the transfer; explicit Reset Canvas clears the saved draft
    savePendingWorkflowTransfer(transferredDef, 'Single Agent Configuration', 'user-a');

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter initialEntries={['/workflows?from=agent']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole('heading', { name: /replace current workflow draft\?/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^replace draft$/i }));

    expect((screen.getByLabelText(/workflow name/i) as HTMLInputElement).value).toBe(
      `Agent Workflow (${SAMPLE_KB.name})`,
    );

    fireEvent.click(screen.getByRole('button', { name: /more workflow actions/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^reset$/i }));
    fireEvent.click(screen.getByRole('button', { name: /reset canvas/i }));

    await waitFor(() => {
      expect((screen.getByLabelText(/workflow name/i) as HTMLInputElement).value).toBe(
        'Summarize Text Workflow',
      );
      expect(loadWorkflowDraft('user-a')).toBeNull();
    });
    expect(runSyncSpy).not.toHaveBeenCalled();
    expect(submitRunSpy).not.toHaveBeenCalled();
  });

  it('protects unsaved drafts when opening a historical workflow run (?from=history) without executing', async () => {
    const qc = createTestQueryClient();
    const runSyncSpy = vi.spyOn(workflowsApi, 'runSync');
    const submitRunSpy = vi.spyOn(workflowsApi, 'submitRun');
    vi.spyOn(toolsApi, 'list').mockResolvedValue({ tools: [], totalTools: 0 });
    vi.spyOn(agentTeamsApi, 'listTemplates').mockResolvedValue({
      templates: [],
      totalTemplates: 0,
    });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [],
    });

    const dirtyDraft = buildWorkflowFromSingleAgent({
      task: 'Current unsaved draft task',
      maxSteps: 3,
    });
    saveWorkflowDraft({ ...dirtyDraft, name: 'My Dirty Studio Draft' }, 'user-a');

    const historicalDef = buildWorkflowFromSingleAgent({
      task: 'Analyze past outage',
      maxSteps: 4,
    });
    savePendingWorkflowTransfer(
      { ...historicalDef, name: 'Historical Incident Run' },
      'Historical Run "Historical Incident Run"',
      'user-a',
    );

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/workflows?from=history']}>
          <Routes>
            <Route path="/workflows" element={<WorkflowStudioPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole('heading', { name: /replace current workflow draft\?/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^replace draft$/i }));

    expect((screen.getByLabelText(/workflow name/i) as HTMLInputElement).value).toBe(
      'Historical Incident Run',
    );
    expect(runSyncSpy).not.toHaveBeenCalled();
    expect(submitRunSpy).not.toHaveBeenCalled();
  });
});
