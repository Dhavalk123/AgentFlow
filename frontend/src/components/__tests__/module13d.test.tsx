import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { agentsApi, agentTeamsApi } from '../../api/modules/agents';
import { knowledgeBasesApi } from '../../api/modules/knowledgeBases';
import { toolsApi } from '../../api/modules/tools';
import { ZERO_UUID_SENTINEL } from '../../lib/agentUtils';
import { queryKeys } from '../../lib/queryKeys';
import { AvailableToolsTab } from '../agents/AvailableToolsTab';
import { MultiAgentTeamsTab } from '../agents/MultiAgentTeamsTab';
import { SafeFormattedText } from '../agents/SafeFormattedText';
import { SingleAgentTab } from '../agents/SingleAgentTab';
import type {
  AgentRunResponse,
  AgentTeamRunResponse,
  AgentTeamTemplateSchema,
  KnowledgeBaseResponse,
  ToolSchema,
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
    description: 'Create concise summaries.',
    requiresKnowledgeBase: false,
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'Source text.', minLength: 10 },
      },
    },
  },
  {
    name: 'ask_knowledge_base',
    description: 'Answer grounded questions.',
    requiresKnowledgeBase: true,
    inputSchema: {
      type: 'object',
      required: ['question'],
      properties: {
        question: { type: 'string', description: 'User question.' },
      },
    },
  },
  {
    name: 'custom_compliance_auditor',
    description: 'Check third-party policy clauses.',
    requiresKnowledgeBase: false,
    inputSchema: {
      type: 'object',
      required: [],
      properties: {},
    },
  },
];

const SAMPLE_KB: KnowledgeBaseResponse = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Policy Docs KB',
  description: 'Company policies and leave rules.',
  documentCount: 2,
  chunkCount: 6,
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

const SAMPLE_TEMPLATES: AgentTeamTemplateSchema[] = [
  {
    id: 'document-analysis',
    title: 'Document Analysis Team',
    description: 'Extract facts and produce an executive brief.',
    requiresKnowledgeBase: false,
    definition: {
      name: 'Document Analysis Team',
      description: 'Two-agent general analysis team.',
      agents: [
        {
          id: 'extractor',
          name: 'Fact Extractor',
          role: 'Extract key metrics',
          instructions: 'Extract exact figures cleanly.',
          allowedTools: ['summarize_text'],
          maxSteps: 3,
        },
        {
          id: 'editor',
          name: 'Brief Writer',
          role: 'Final executive brief',
          instructions: 'Produce a structured final brief.',
          allowedTools: [],
          maxSteps: 2,
        },
      ],
    },
  },
  {
    id: 'research-and-review',
    title: 'Research and Review',
    description: 'Search a knowledge base and review citations.',
    requiresKnowledgeBase: true,
    definition: {
      name: 'Research and Review',
      description: 'Grounded KB team.',
      knowledgeBaseId: ZERO_UUID_SENTINEL,
      agents: [
        {
          id: 'researcher',
          name: 'KB Researcher',
          role: 'Search KB',
          instructions: 'Query documents accurately.',
          allowedTools: ['ask_knowledge_base'],
          maxSteps: 3,
        },
        {
          id: 'reviewer',
          name: 'Citation Reviewer',
          role: 'Verify grounding',
          instructions: 'Ensure claims cite [Source N].',
          allowedTools: [],
          maxSteps: 2,
        },
      ],
    },
  },
];

describe('Module 13D Agents, Tools, and Teams Components', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('SafeFormattedText renders formatted prose and [Source N] buttons while escaping raw HTML tags', () => {
    const onCitationClick = vi.fn();
    const { container } = render(
      <SafeFormattedText
        text={`**Summary:** Policy allows 20 days leave [Source 1].\n- Keep \`strict\` scope\n<script>alert("xss")</script>`}
        validReferences={new Set(['[Source 1]'])}
        onCitationClick={onCitationClick}
      />,
    );

    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByText('<script>alert("xss")</script>')).toBeInTheDocument();
    expect(screen.getByText('Summary:')).toBeInTheDocument();
    expect(screen.getByText('strict')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '[Source 1]' }));
    expect(onCitationClick).toHaveBeenCalledWith('[Source 1]');
  });

  it('AvailableToolsTab renders known + unknown tools, expands parameter schema, and retries on 503', async () => {
    const qc = createTestQueryClient();
    const listSpy = vi
      .spyOn(toolsApi, 'list')
      .mockRejectedValueOnce(
        new ApiError({
          message: 'Registry unavailable',
          status: 503,
          code: 'TOOL_REGISTRY_UNAVAILABLE',
        }),
      )
      .mockResolvedValueOnce({
        tools: SAMPLE_TOOLS,
        totalTools: SAMPLE_TOOLS.length,
      });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AvailableToolsTab />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    await waitFor(() => {
      expect(screen.getByText('3 registered')).toBeInTheDocument();
    });

    expect(screen.getByText('Summarize Text')).toBeInTheDocument();
    expect(screen.getByText('Custom Compliance Auditor')).toBeInTheDocument();
    expect(screen.getByText('Requires Documents')).toBeInTheDocument();

    // Expand schema for summarize_text
    const toggleButtons = screen.getAllByRole('button', { name: /parameters & schema/i });
    fireEvent.click(toggleButtons[0]);

    await waitFor(() => {
      expect(screen.getByText('Min length: 10')).toBeInTheDocument();
    });
    expect(listSpy).toHaveBeenCalledTimes(2);
  });

  it('SingleAgentTab validates input, toggles KB tool scope, prevents duplicate submits, invalidates history, and separates cited vs retrieved sources', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    vi.spyOn(toolsApi, 'list').mockResolvedValue({
      tools: SAMPLE_TOOLS.slice(0, 2),
      totalTools: 2,
    });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [SAMPLE_KB],
    });

    let resolveRun!: (value: AgentRunResponse) => void;
    const runSpy = vi.spyOn(agentsApi, 'run').mockImplementation(
      () =>
        new Promise<AgentRunResponse>((resolve) => {
          resolveRun = resolve;
        }),
    );

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SingleAgentTab />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Tools Active for This Single-Agent Run')).toBeInTheDocument();
    });

    // Initially no KB selected -> document tools are inactive
    expect(screen.getByText('General tools only (KB tools hidden)')).toBeInTheDocument();

    // Empty submit shows inline validation without calling API
    fireEvent.click(screen.getByRole('button', { name: /run agent/i }));
    await waitFor(() => {
      expect(screen.getByText('Please describe a task for the agent to perform.')).toBeInTheDocument();
    });
    expect(runSpy).not.toHaveBeenCalled();

    // Select KB -> KB tools activate
    fireEvent.change(screen.getByLabelText(/documents agent can access/i), {
      target: { value: SAMPLE_KB.id },
    });
    expect(screen.getByText('General + Document tools enabled')).toBeInTheDocument();

    // Fill valid task + maxSteps
    fireEvent.change(screen.getByLabelText(/task instruction/i), {
      target: { value: '  Summarize leave rules with citations.  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /execution limits & safety bounds/i }));
    fireEvent.change(screen.getByLabelText(/maximum execution steps/i), {
      target: { value: '4' },
    });

    // Submit once and try duplicate submit while in flight
    fireEvent.click(screen.getByRole('button', { name: /run agent/i }));
    await waitFor(() => {
      expect(runSpy).toHaveBeenCalledTimes(1);
    });
    expect(runSpy.mock.calls[0][0]).toEqual({
      task: 'Summarize leave rules with citations.',
      maxSteps: 4,
      knowledgeBaseId: SAMPLE_KB.id,
    });

    // Duplicate click while pending must not invoke a second request
    fireEvent.click(screen.getByRole('button', { name: /running agent/i }));
    expect(runSpy).toHaveBeenCalledTimes(1);

    resolveRun({
      answer: 'Employees receive 20 days annual paid leave [Source 1].',
      status: 'completed',
      model: 'gemini-2.5-flash',
      knowledgeBaseId: SAMPLE_KB.id,
      stepsExecuted: 2,
      totalToolCalls: 1,
      durationMs: 1240,
      sourceReferences: ['[Source 1]'],
      sources: [
        {
          reference: '[Source 1]',
          documentId: 'doc-1',
          filename: 'handbook.pdf',
          chunkId: 'chunk-1',
          chunkIndex: 0,
          score: 0.91,
          cited: true,
        },
        {
          reference: '[Source 2]',
          documentId: 'doc-1',
          filename: 'handbook.pdf',
          chunkId: 'chunk-2',
          chunkIndex: 1,
          score: 0.42,
          cited: false,
        },
      ],
      trace: [
        {
          step: 1,
          iteration: 1,
          toolName: 'ask_knowledge_base',
          arguments: { question: 'What is the annual leave policy?' },
          status: 'completed',
          durationMs: 680,
          resultSummary: 'Found leave policy answer.',
          error: null,
        },
      ],
    });

    await waitFor(() => {
      expect(screen.getByText(/Employees receive 20 days annual paid leave/i)).toBeInTheDocument();
    });

    // Cited vs retrieved-only separation
    expect(screen.getByText(/Sources Cited in Final Output \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Retrieved by Tools \(Not Cited in Final Output\) \(1\)/i)).toBeInTheDocument();

    // Execution history invalidated without automatic retries
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.executions.all });
  });

  it('SingleAgentTab surfaces partialExecution traces and does not auto-retry on 503 failure', async () => {
    const qc = createTestQueryClient();
    vi.spyOn(toolsApi, 'list').mockResolvedValue({
      tools: SAMPLE_TOOLS.slice(0, 1),
      totalTools: 1,
    });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [],
    });

    const runSpy = vi.spyOn(agentsApi, 'run').mockRejectedValueOnce(
      new ApiError({
        message: 'Gemini temporarily unavailable',
        status: 503,
        code: 'AI_PROVIDER_ERROR',
        partialExecution: {
          status: 'failed',
          model: 'gemini-2.5-flash',
          knowledgeBaseId: null,
          stepsExecuted: 2,
          totalToolCalls: 1,
          durationMs: 2100,
          sources: [],
          sourceReferences: [],
          trace: [
            {
              step: 1,
              iteration: 1,
              toolName: 'summarize_text',
              arguments: { text: 'Initial notes' },
              status: 'completed',
              durationMs: 500,
              resultSummary: 'Summarized partial input.',
              error: null,
            },
          ],
          error: { code: 'AI_PROVIDER_ERROR', message: 'Upstream 503' },
        },
      }),
    );

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SingleAgentTab />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText(/task instruction/i), {
      target: { value: 'Analyze quarterly notes.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /run agent/i }));

    await waitFor(() => {
      expect(screen.getByText('Progress Completed Before Stopping')).toBeInTheDocument();
    });
    expect(screen.getByText('Summarized partial input.')).toBeInTheDocument();
    expect(runSpy).toHaveBeenCalledTimes(1);
  });

  it('MultiAgentTeamsTab loads templates without auto-running, supports reordering, outdated validation notice, handoffs, unexecuted agents, local presets, and execution invalidation', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    vi.spyOn(toolsApi, 'list').mockResolvedValue({
      tools: SAMPLE_TOOLS.slice(0, 2),
      totalTools: 2,
    });
    vi.spyOn(knowledgeBasesApi, 'list').mockResolvedValue({
      knowledgeBases: [SAMPLE_KB],
    });
    vi.spyOn(agentTeamsApi, 'listTemplates').mockResolvedValue({
      templates: SAMPLE_TEMPLATES,
      totalTemplates: SAMPLE_TEMPLATES.length,
    });
    const validateSpy = vi.spyOn(agentTeamsApi, 'validate').mockResolvedValue({
      valid: true,
      name: 'Document Analysis Team',
      description: 'Two-agent general analysis team.',
      agentCount: 2,
      agentIds: ['extractor', 'editor'],
      knowledgeBaseId: null,
      warnings: [],
    });

    const teamRunResponse: AgentTeamRunResponse = {
      teamName: 'Document Analysis Team',
      finalAnswer: 'Revenue reached $1.2M with 18% margin.',
      status: 'budget_exhausted',
      knowledgeBaseId: null,
      agentsExecuted: 1,
      totalStepsExecuted: 3,
      totalToolCalls: 1,
      durationMs: 3250,
      sources: [],
      sourceReferences: [],
      error: {
        code: 'AGENT_TEAM_BUDGET_EXHAUSTED',
        message: 'Stopped early due to iteration cap.',
      },
      agentResults: [
        {
          agentId: 'extractor',
          name: 'Fact Extractor',
          role: 'Extract key metrics',
          allowedTools: ['summarize_text'],
          status: 'completed',
          answer: 'Extracted metrics: Revenue $1.2M.',
          stepsExecuted: 3,
          totalToolCalls: 1,
          durationMs: 3250,
          sources: [],
          sourceReferences: [],
          trace: [
            {
              step: 1,
              iteration: 1,
              toolName: 'summarize_text',
              arguments: { text: 'Q4 figures' },
              status: 'completed',
              durationMs: 410,
              resultSummary: 'Extracted revenue & margin.',
              error: null,
            },
          ],
          handoffMetadata: {
            includedAgentIds: ['extractor'],
            handoffCharacters: 900,
            entryBoundedCharacters: 900,
            originalCharacters: 1250,
            entryTruncated: true,
            aggregateTruncated: false,
            truncated: true,
          },
          error: null,
        },
      ],
    };

    const runTeamSpy = vi.spyOn(agentTeamsApi, 'run').mockResolvedValueOnce(teamRunResponse);

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MultiAgentTeamsTab />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Templates start collapsed -> expand and load without triggering /run
    fireEvent.click(screen.getByRole('button', { name: /show templates/i }));
    await waitFor(() => {
      expect(screen.getByText('Research and Review')).toBeInTheDocument();
    });
    expect(runTeamSpy).not.toHaveBeenCalled();

    // Load Document Analysis Team template cleanly
    const useTemplateButtons = screen.getAllByRole('button', { name: /use template/i });
    fireEvent.click(useTemplateButtons[0]);

    await waitFor(() => {
      expect(screen.getByDisplayValue('Document Analysis Team')).toBeInTheDocument();
    });

    // Save preset locally, verify saved counter increments, and delete it via drawer
    fireEvent.click(screen.getByRole('button', { name: /save locally/i }));
    expect(screen.getByRole('button', { name: /^saved \(1\)$/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^saved \(1\)$/i }));
    expect(screen.getByText(/Saved Teams on This Device/i)).toBeInTheDocument();

    // Stale KB preset notice check & deletion of preset
    fireEvent.click(screen.getByRole('button', { name: /delete saved team/i }));
    expect(screen.getByRole('button', { name: /^saved \(0\)$/i })).toBeInTheDocument();

    // Validate Team
    fireEvent.click(screen.getByRole('button', { name: /validate team/i }));
    await waitFor(() => {
      expect(validateSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Validated')).toBeInTheDocument();
    });

    // Reorder first agent down -> preserves IDs and flags validation as outdated
    fireEvent.click(screen.getByRole('button', { name: /move agent fact extractor down/i }));
    await waitFor(() => {
      expect(screen.getByText('Validation Outdated')).toBeInTheDocument();
    });

    // Move back up so order matches original before running
    fireEvent.click(screen.getByRole('button', { name: /move agent fact extractor up/i }));

    // Add & Remove an agent to verify ID uniqueness and count transitions
    fireEvent.click(screen.getByRole('button', { name: /add agent/i }));
    expect(screen.getByText(/team agents \(3 \/ 4\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /remove agent agent 3/i }));
    expect(screen.getByText(/team agents \(2 \/ 4\)/i)).toBeInTheDocument();

    // Enter task and run team
    fireEvent.change(screen.getByLabelText(/team task instruction/i), {
      target: { value: 'Summarize Q4 metrics safely.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /run team/i }));

    await waitFor(() => {
      expect(runTeamSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Revenue reached \$1\.2M with 18% margin\./i)).toBeInTheDocument();
    });

    // Budget meters rendered & unexecuted 2nd agent card rendered explicitly
    expect(screen.getByText('Aggregate Steps')).toBeInTheDocument();
    expect(screen.getByText('3 / 20')).toBeInTheDocument();
    expect(screen.getByText('Time vs Budget')).toBeInTheDocument();
    expect(screen.getByText('Not Executed')).toBeInTheDocument();
    expect(
      screen.getByText(/Did not run because an earlier agent stopped execution\./i),
    ).toBeInTheDocument();

    // Expand handoff metadata inspector and verify accurate pre- vs post-cap counts
    fireEvent.click(
      screen.getByRole('button', { name: /information passed from previous agents/i }),
    );
    expect(screen.getByText('1250')).toBeInTheDocument();
    expect(screen.getAllByText('900').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Per-agent capped:/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/Backend caps each agent entry at 900 characters/i),
    ).not.toBeInTheDocument();

    // Last executed agent auto-expands -> toggle collapse & expand cleanly
    const traceSection = screen.getByLabelText('Per-agent execution breakdown');
    expect(within(traceSection).getByText('Extracted revenue & margin.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^collapse$/i }));
    expect(within(traceSection).queryByText('Extracted revenue & margin.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /inspect output & trace/i }));
    expect(within(traceSection).getByText('Extracted revenue & margin.')).toBeInTheDocument();

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.executions.all });
  });
});
