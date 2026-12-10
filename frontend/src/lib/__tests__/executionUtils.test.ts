import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/client';
import {
  buildStatusDistribution,
  buildTypeDistribution,
  computeExecutionKpis,
  computePaginationInfo,
  describeFriendlyBackendError,
  formatDuration,
  formatMetricLabel,
  formatOperationName,
  getExecutionStatusInfo,
  getExecutionTypeInfo,
  INITIAL_EXECUTION_FILTERS,
  localDateToBoundaryIso,
  resolveKnowledgeBaseName,
  serializeExecutionFilterParams,
  summarizeKnowledgeBases,
  validateDateRange,
} from '../executionUtils';
import type { ExecutionStatsResponse, KnowledgeBaseResponse } from '../../types/api';

describe('executionUtils — KPI & success rate calculations', () => {
  it('computes success rate using terminal executions only (excluding queued and running)', () => {
    const stats: ExecutionStatsResponse = {
      totalExecutions: 10,
      successfulExecutions: 6,
      failedExecutions: 1,
      cancelledExecutions: 1,
      inProgressExecutions: 2,
      averageDurationMs: 1450.5,
      countsByType: { agent: 6, workflow: 4 },
      countsByStatus: {
        completed: 6,
        failed: 1,
        cancelled: 1,
        running: 1,
        queued: 1,
      },
    };

    const kpis = computeExecutionKpis(stats);
    expect(kpis.terminalExecutions).toBe(8);
    expect(kpis.successRatePercent).toBe(75);
    expect(kpis.runningCount).toBe(1);
    expect(kpis.queuedCount).toBe(1);
    expect(kpis.rawFailedCount).toBe(1);
    expect(kpis.timedOutCount).toBe(0);
    expect(kpis.budgetExhaustedCount).toBe(0);
  });

  it('handles zero executions and active-only runs without division by zero', () => {
    const zeroStats: ExecutionStatsResponse = {
      totalExecutions: 0,
      successfulExecutions: 0,
      failedExecutions: 0,
      cancelledExecutions: 0,
      inProgressExecutions: 0,
      averageDurationMs: null,
      countsByType: {},
      countsByStatus: {},
    };
    expect(computeExecutionKpis(zeroStats).successRatePercent).toBeNull();
    expect(computeExecutionKpis(zeroStats).averageDurationMs).toBeNull();

    const activeOnlyStats: ExecutionStatsResponse = {
      totalExecutions: 3,
      successfulExecutions: 0,
      failedExecutions: 0,
      cancelledExecutions: 0,
      inProgressExecutions: 3,
      averageDurationMs: null,
      countsByType: { workflow: 3 },
      countsByStatus: { running: 2, queued: 1 },
    };
    const kpis = computeExecutionKpis(activeOnlyStats);
    expect(kpis.terminalExecutions).toBe(0);
    expect(kpis.successRatePercent).toBeNull();
  });
});

describe('executionUtils — formatting & unknown values', () => {
  it('formats durations into ms, s, and m cleanly and handles null/negative values', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(undefined)).toBe('—');
    expect(formatDuration(-5)).toBe('—');
    expect(formatDuration(0)).toBe('0 ms');
    expect(formatDuration(425)).toBe('425 ms');
    expect(formatDuration(1450)).toBe('1.45 s');
    expect(formatDuration(12400)).toBe('12.4 s');
    expect(formatDuration(95000)).toBe('1m 35s');
    expect(formatDuration(120000)).toBe('2m');
  });

  it('formats known and unknown execution types and statuses safely', () => {
    expect(getExecutionTypeInfo('rag').label).toBe('Ask Your Documents');
    expect(getExecutionTypeInfo('custom_batch_job').label).toBe('Custom Batch Job');
    expect(getExecutionTypeInfo('custom_batch_job').technicalName).toBe('custom_batch_job');

    expect(getExecutionStatusInfo('budget_exhausted').label).toBe('Limit Reached');
    expect(getExecutionStatusInfo('budget_exhausted').isTerminal).toBe(true);
    expect(getExecutionStatusInfo('running').isTerminal).toBe(false);
    expect(getExecutionStatusInfo('paused_manual')).toEqual({
      label: 'Paused Manual',
      tone: 'neutral',
      color: '#64748b',
      isTerminal: true,
    });
  });

  it('preserves unknown distribution entries and formats generic metrics', () => {
    const types = buildTypeDistribution({ llm_generation: 3, custom_eval: 1 });
    expect(types.map((t) => t.key)).toEqual(['llm_generation', 'custom_eval']);
    expect(types[0].percentage).toBe(75);
    expect(types[1].percentage).toBe(25);

    const statuses = buildStatusDistribution({ completed: 4, timed_out: 1, mystery_state: 1 });
    expect(statuses.map((s) => s.key)).toContain('mystery_state');

    expect(formatOperationName('generate_text')).toBe('AI Text Generation');
    expect(formatOperationName('Candidate Screening')).toBe('Candidate Screening');
    expect(formatMetricLabel('stepsExecuted')).toBe('Steps Taken');
    expect(formatMetricLabel('customLatencyScore')).toBe('Custom Latency Score');
  });
});

describe('executionUtils — filters, dates, pagination & knowledge bases', () => {
  it('validates date ranges and serializes filters + bounds safely', () => {
    expect(validateDateRange('', '')).toBeNull();
    expect(validateDateRange('2026-12-01', '2026-12-10')).toBeNull();
    expect(validateDateRange('2026-12-11', '2026-12-10')).toBe(
      'Start date cannot be later than end date.',
    );

    const startIso = localDateToBoundaryIso('2026-12-10', 'start');
    const endIso = localDateToBoundaryIso('2026-12-10', 'end');
    expect(startIso).toBeDefined();
    expect(endIso).toBeDefined();
    expect(new Date(startIso!).getTime()).toBeLessThan(new Date(endIso!).getTime());

    const params = serializeExecutionFilterParams(
      {
        ...INITIAL_EXECUTION_FILTERS,
        executionType: 'agent',
        status: 'failed',
        fromDate: '2026-12-10',
      },
      { limit: 200, offset: -5 },
    );
    expect(params).toEqual({
      limit: 100,
      offset: 0,
      executionType: 'agent',
      status: 'failed',
      fromDate: startIso,
    });
  });

  it('computes pagination range and flags accurately including empty and out-of-range offsets', () => {
    expect(computePaginationInfo(0, 20, 0)).toEqual({
      currentPage: 1,
      totalPages: 1,
      rangeStart: 0,
      rangeEnd: 0,
      hasPrev: false,
      hasNext: false,
    });

    expect(computePaginationInfo(45, 20, 20)).toEqual({
      currentPage: 2,
      totalPages: 3,
      rangeStart: 21,
      rangeEnd: 40,
      hasPrev: true,
      hasNext: true,
    });

    expect(computePaginationInfo(45, 20, 40)).toEqual({
      currentPage: 3,
      totalPages: 3,
      rangeStart: 41,
      rangeEnd: 45,
      hasPrev: true,
      hasNext: false,
    });

    expect(computePaginationInfo(20, 20, 40)).toEqual({
      currentPage: 1,
      totalPages: 1,
      rangeStart: 0,
      rangeEnd: 0,
      hasPrev: true,
      hasNext: false,
    });
  });

  it('aggregates KB totals and resolves missing/deleted KBs cleanly', () => {
    const kbs: KnowledgeBaseResponse[] = [
      {
        id: '11111111-1111-1111-1111-111111111111',
        name: 'HR Policies',
        description: '',
        documentCount: 2,
        chunkCount: 15,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
      {
        id: '22222222-2222-2222-2222-222222222222',
        name: 'Product Specs',
        description: '',
        documentCount: 4,
        chunkCount: 25,
        createdAt: '2026-12-03T00:00:00.000Z',
        updatedAt: '2026-12-04T00:00:00.000Z',
      },
    ];

    expect(summarizeKnowledgeBases([])).toEqual({
      totalKnowledgeBases: 0,
      totalDocuments: 0,
      totalChunks: 0,
    });
    expect(summarizeKnowledgeBases(kbs)).toEqual({
      totalKnowledgeBases: 2,
      totalDocuments: 6,
      totalChunks: 40,
    });

    const kbMap = new Map(kbs.map((k) => [k.id, k]));
    expect(resolveKnowledgeBaseName(kbs[0].id, kbMap, false)).toEqual({
      label: 'HR Policies',
      isDeletedOrMissing: false,
    });
    expect(resolveKnowledgeBaseName('99999999-9999-9999-9999-999999999999', kbMap, false)).toEqual({
      label: 'Deleted KB (99999999…)',
      isDeletedOrMissing: true,
    });
  });

  it('maps technical ApiErrors into human-friendly copy while keeping technical details', () => {
    const dbErr = new ApiError({
      message: 'Pool connection failed',
      status: 503,
      code: 'DATABASE_UNAVAILABLE',
    });
    const info = describeFriendlyBackendError(dbErr, 'Activity history');
    expect(info.title).toBe('Activity history temporarily unavailable');
    expect(info.technicalCode).toBe('DATABASE_UNAVAILABLE');
    expect(info.friendlyMessage).not.toContain('DATABASE_UNAVAILABLE');
  });
});
