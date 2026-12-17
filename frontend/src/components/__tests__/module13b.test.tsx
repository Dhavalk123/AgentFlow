import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { executionsApi } from '../../api/modules/executions';
import { workflowsApi } from '../../api/modules/workflows';
import { ActiveWorkflowRunsCard } from '../dashboard/ActiveWorkflowRunsCard';
import { DashboardKpis } from '../dashboard/DashboardKpis';
import { ExecutionAnalyticsCharts } from '../dashboard/ExecutionAnalyticsCharts';
import { ExecutionDetailDrawer } from '../executions/ExecutionDetailDrawer';
import type { ExecutionStatsResponse, KnowledgeBaseResponse } from '../../types/api';

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

describe('Module 13B Components', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('DashboardKpis renders error card cleanly without fake zeros on failure', () => {
    const err = new ApiError({
      message: 'Pool down',
      status: 503,
      code: 'DATABASE_UNAVAILABLE',
    });

    render(
      <DashboardKpis
        stats={undefined}
        isLoading={false}
        isError={true}
        error={err}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Performance metrics temporarily unavailable',
    );
    expect(screen.queryByText('Total Activity')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /show technical error details/i }));
    expect(screen.getByText('DATABASE_UNAVAILABLE')).toBeInTheDocument();
  });

  it('DashboardKpis and ExecutionAnalyticsCharts handle zero and populated stats accurately', () => {
    const emptyStats: ExecutionStatsResponse = {
      totalExecutions: 0,
      successfulExecutions: 0,
      failedExecutions: 0,
      cancelledExecutions: 0,
      inProgressExecutions: 0,
      averageDurationMs: null,
      countsByType: {},
      countsByStatus: {},
    };

    const { rerender } = render(
      <>
        <DashboardKpis
          stats={emptyStats}
          isLoading={false}
          isError={false}
          error={null}
          onRetry={vi.fn()}
        />
        <ExecutionAnalyticsCharts
          stats={emptyStats}
          isLoading={false}
          isError={false}
          error={null}
          onRetry={vi.fn()}
        />
      </>,
    );

    expect(screen.getByText('No finished runs yet')).toBeInTheDocument();
    expect(screen.getByText('No timed executions recorded')).toBeInTheDocument();
    expect(screen.getByText('No feature activity yet')).toBeInTheDocument();

    const populated: ExecutionStatsResponse = {
      totalExecutions: 12,
      successfulExecutions: 8,
      failedExecutions: 2,
      cancelledExecutions: 1,
      inProgressExecutions: 1,
      averageDurationMs: 2500,
      countsByType: { agent: 7, workflow: 5 },
      countsByStatus: { completed: 8, failed: 1, timed_out: 1, cancelled: 1, running: 1 },
    };

    rerender(
      <>
        <DashboardKpis
          stats={populated}
          isLoading={false}
          isError={false}
          error={null}
          onRetry={vi.fn()}
        />
        <ExecutionAnalyticsCharts
          stats={populated}
          isLoading={false}
          isError={false}
          error={null}
          onRetry={vi.fn()}
        />
      </>,
    );

    // 8 completed / 11 terminal = 72.7%
    expect(screen.getByText('72.7%')).toBeInTheDocument();
    expect(screen.getByText('2.50 s')).toBeInTheDocument();
    expect(screen.getByText('AI Agent')).toBeInTheDocument();
    expect(screen.getByText('Workflow')).toBeInTheDocument();
  });

  it('DashboardKpis renders optional Knowledge Base summary and ExecutionAnalyticsCharts updates donut readout on hover', () => {
    const stats: ExecutionStatsResponse = {
      totalExecutions: 10,
      successfulExecutions: 8,
      failedExecutions: 2,
      cancelledExecutions: 0,
      inProgressExecutions: 0,
      averageDurationMs: 1200,
      countsByType: { workflow: 6, agent: 4 },
      countsByStatus: { completed: 8, failed: 2 },
    };

    render(
      <>
        <DashboardKpis
          stats={stats}
          isLoading={false}
          isError={false}
          error={null}
          knowledgeBaseCount={2}
          documentCount={5}
          onRetry={vi.fn()}
        />
        <ExecutionAnalyticsCharts
          stats={stats}
          isLoading={false}
          isError={false}
          error={null}
          onRetry={vi.fn()}
        />
      </>,
    );

    const kbSummaryLabel = screen.getByText(/Knowledge Bases \(5 docs\)/i);
    const kbSummaryPill = kbSummaryLabel.parentElement;
    expect(kbSummaryPill).not.toBeNull();
    expect(within(kbSummaryPill!).getByText('2')).toBeInTheDocument();

    const donutSvg = screen.getByRole('img', {
      name: /status distribution across 10 total executions/i,
    });
    const donutReadoutContainer = donutSvg.parentElement;
    expect(donutReadoutContainer).not.toBeNull();
    expect(within(donutReadoutContainer!).getByText('10')).toBeInTheDocument();
    expect(within(donutReadoutContainer!).getByText('Total')).toBeInTheDocument();

    const statusLegend = screen.getByRole('list', { name: /status distribution legend/i });
    const completedLegendItem = within(statusLegend).getByText('Completed').closest('li');
    expect(completedLegendItem).not.toBeNull();

    fireEvent.mouseEnter(completedLegendItem!);
    expect(within(donutReadoutContainer!).getByText('80%')).toBeInTheDocument();
    expect(within(donutReadoutContainer!).getByText('Completed')).toBeInTheDocument();
    expect(within(donutReadoutContainer!).queryByText('Total')).not.toBeInTheDocument();

    fireEvent.mouseLeave(completedLegendItem!);
    expect(within(donutReadoutContainer!).getByText('10')).toBeInTheDocument();
    expect(within(donutReadoutContainer!).getByText('Total')).toBeInTheDocument();
    expect(within(donutReadoutContainer!).queryByText('80%')).not.toBeInTheDocument();
  });

  it('ExecutionDetailDrawer fetches detail, shows truncated preview disclaimer, metrics, and workflow link', async () => {
    const execId = '11111111-1111-1111-1111-111111111111';
    const runId = '22222222-2222-2222-2222-222222222222';
    const kbId = '33333333-3333-3333-3333-333333333333';

    vi.spyOn(executionsApi, 'get').mockResolvedValueOnce({
      id: execId,
      executionType: 'workflow',
      operationName: 'Policy Research Workflow',
      status: 'completed',
      model: null,
      knowledgeBaseId: kbId,
      workflowRunId: runId,
      durationMs: 3200,
      outputPreview: 'Short summary preview text.',
      metrics: { executedNodes: 4, persistent: true },
      error: null,
      createdAt: '2026-12-10T10:00:00.000Z',
      startedAt: '2026-12-10T10:00:00.100Z',
      completedAt: '2026-12-10T10:00:03.300Z',
      inputMetadata: { workflowName: 'Policy Research Workflow', nodeCount: 4 },
    });

    const kbMap = new Map<string, KnowledgeBaseResponse>([
      [
        kbId,
        {
          id: kbId,
          name: 'Company Handbook',
          description: '',
          documentCount: 3,
          chunkCount: 22,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    ]);

    const qc = createTestQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ExecutionDetailDrawer
            executionId={execId}
            onClose={vi.fn()}
            knowledgeBaseMap={kbMap}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Company Handbook')).toBeInTheDocument();
    });

    expect(
      screen.getByText(/Preview only — truncated by server at 400 characters/i),
    ).toBeInTheDocument();
    expect(screen.getByText('Short summary preview text.')).toBeInTheDocument();
    expect(screen.getByText('Workflow Steps Completed')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /view full workflow run/i }),
    ).toHaveAttribute('href', `/workflows/runs/${runId}`);
  });

  it('ActiveWorkflowRunsCard requires confirmation and reports requested vs confirmed cancellation', async () => {
    const runId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

    vi.spyOn(workflowsApi, 'listRuns').mockImplementation(async (params) => {
      if (params?.status === 'running') {
        return {
          runs: [
            {
              id: runId,
              workflowName: 'Candidate Screening',
              knowledgeBaseId: null,
              status: 'running',
              executedNodes: 1,
              currentNodeId: 'extract_candidate',
              durationMs: 1200,
              queueWaitMs: 25,
              error: null,
              cancelRequestedAt: null,
              createdAt: '2026-12-10T10:00:00.000Z',
              startedAt: '2026-12-10T10:00:00.025Z',
              completedAt: null,
            },
          ],
          total: 1,
          limit: 20,
          offset: 0,
        };
      }
      return { runs: [], total: 0, limit: 20, offset: 0 };
    });

    vi.spyOn(workflowsApi, 'cancelRun').mockResolvedValueOnce({
      runId,
      status: 'running',
      cancelRequestedAt: '2026-12-10T10:00:02.000Z',
      completedAt: null,
      error: null,
    });

    const qc = createTestQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ActiveWorkflowRunsCard />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Candidate Screening')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Cancel active workflow run?');

    fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Cancellation requested\. Waiting for the active workflow step/i),
      ).toBeInTheDocument();
    });
  });
});
