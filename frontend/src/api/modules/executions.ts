import { apiClient } from '../client';
import type {
  ExecutionDetailResponse,
  ExecutionListParams,
  ExecutionListResponse,
  ExecutionStatsParams,
  ExecutionStatsResponse,
} from '../../types/api';

export const executionsApi = {
  list: (params?: ExecutionListParams, signal?: AbortSignal) =>
    apiClient.get<ExecutionListResponse>('/api/executions', {
      signal,
      query: params ? { ...params } : undefined,
    }),

  stats: (params?: ExecutionStatsParams, signal?: AbortSignal) =>
    apiClient.get<ExecutionStatsResponse>('/api/executions/stats', {
      signal,
      query: params ? { ...params } : undefined,
    }),

  get: (executionId: string, signal?: AbortSignal) =>
    apiClient.get<ExecutionDetailResponse>(
      `/api/executions/${encodeURIComponent(executionId)}`,
      { signal },
    ),
};
