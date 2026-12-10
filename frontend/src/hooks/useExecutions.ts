import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { executionsApi } from '../api';
import { queryKeys } from '../lib/queryKeys';
import type {
  ExecutionDetailResponse,
  ExecutionListParams,
  ExecutionListResponse,
  ExecutionStatsParams,
  ExecutionStatsResponse,
} from '../types/api';

export function useExecutionStats(
  params?: ExecutionStatsParams,
  options?: { enabled?: boolean; refetchIntervalMs?: number | false },
) {
  return useQuery<ExecutionStatsResponse, Error>({
    queryKey: queryKeys.executions.stats(params),
    queryFn: ({ signal }) => executionsApi.stats(params, signal),
    placeholderData: keepPreviousData,
    enabled: options?.enabled ?? true,
    staleTime: 15_000,
    refetchInterval: options?.refetchIntervalMs ?? false,
  });
}

export function useExecutionsList(
  params?: ExecutionListParams,
  options?: { enabled?: boolean; refetchIntervalMs?: number | false },
) {
  return useQuery<ExecutionListResponse, Error>({
    queryKey: queryKeys.executions.lists(params),
    queryFn: ({ signal }) => executionsApi.list(params, signal),
    placeholderData: keepPreviousData,
    enabled: options?.enabled ?? true,
    staleTime: 15_000,
    refetchInterval: options?.refetchIntervalMs ?? false,
  });
}

export function useExecutionDetail(executionId: string | null) {
  return useQuery<ExecutionDetailResponse, Error>({
    queryKey: queryKeys.executions.detail(executionId ?? ''),
    queryFn: ({ signal }) => executionsApi.get(executionId!, signal),
    enabled: Boolean(executionId),
    staleTime: 30_000,
  });
}
