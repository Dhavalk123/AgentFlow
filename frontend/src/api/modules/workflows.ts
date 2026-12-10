import { apiClient } from '../client';
import { API_TIMEOUTS } from '../config';
import type {
  WorkflowDefinitionSchema,
  WorkflowRunCancelResponse,
  WorkflowRunDetailResponse,
  WorkflowRunListParams,
  WorkflowRunListResponse,
  WorkflowRunRequest,
  WorkflowRunResponse,
  WorkflowRunStatus,
  WorkflowRunStepListResponse,
  WorkflowRunSubmitResponse,
  WorkflowTemplateListResponse,
  WorkflowValidateResponse,
} from '../../types/api';

export const WORKFLOW_TERMINAL_STATUSES: ReadonlySet<WorkflowRunStatus> = new Set([
  'completed',
  'failed',
  'timed_out',
  'cancelled',
]);

export function isWorkflowRunTerminal(status: WorkflowRunStatus | undefined): boolean {
  return status !== undefined && WORKFLOW_TERMINAL_STATUSES.has(status);
}

export const workflowsApi = {
  listTemplates: (signal?: AbortSignal) =>
    apiClient.get<WorkflowTemplateListResponse>('/api/workflows/templates', { signal }),

  validate: (payload: WorkflowDefinitionSchema, signal?: AbortSignal) =>
    apiClient.post<WorkflowValidateResponse>('/api/workflows/validate', payload, {
      signal,
    }),

  runSync: (payload: WorkflowRunRequest, signal?: AbortSignal) =>
    apiClient.post<WorkflowRunResponse>('/api/workflows/run', payload, {
      signal,
      timeoutMs: API_TIMEOUTS.longRunningMs,
    }),

  submitRun: (payload: WorkflowRunRequest, signal?: AbortSignal) =>
    apiClient.post<WorkflowRunSubmitResponse>('/api/workflows/runs', payload, {
      signal,
    }),

  listRuns: (params?: WorkflowRunListParams, signal?: AbortSignal) =>
    apiClient.get<WorkflowRunListResponse>('/api/workflows/runs', {
      signal,
      query: params
        ? {
            limit: params.limit,
            offset: params.offset,
            status: params.status,
          }
        : undefined,
    }),

  getRun: (runId: string, signal?: AbortSignal) =>
    apiClient.get<WorkflowRunDetailResponse>(
      `/api/workflows/runs/${encodeURIComponent(runId)}`,
      { signal },
    ),

  getRunSteps: (runId: string, signal?: AbortSignal) =>
    apiClient.get<WorkflowRunStepListResponse>(
      `/api/workflows/runs/${encodeURIComponent(runId)}/steps`,
      { signal },
    ),

  cancelRun: (runId: string, signal?: AbortSignal) =>
    apiClient.post<WorkflowRunCancelResponse>(
      `/api/workflows/runs/${encodeURIComponent(runId)}/cancel`,
      undefined,
      { signal },
    ),
};
