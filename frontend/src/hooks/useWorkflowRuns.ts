import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { workflowsApi } from '../api';
import { cacheInvalidation, queryKeys } from '../lib/queryKeys';
import type {
  WorkflowRunCancelResponse,
  WorkflowRunListParams,
  WorkflowRunListResponse,
} from '../types/api';

const ACTIVE_WORKFLOW_POLL_MS = 2_500;
const IDLE_DISCOVERY_POLL_MS = 20_000;

export function useWorkflowRuns(params?: WorkflowRunListParams) {
  return useQuery<WorkflowRunListResponse, Error>({
    queryKey: queryKeys.workflows.runs(params),
    queryFn: ({ signal }) => workflowsApi.listRuns(params, signal),
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      // Poll fast while active runs exist; fall back to light background discovery otherwise.
      if (query.state.status === 'error') {
        return false;
      }
      const runs = query.state.data?.runs ?? [];
      const hasActive = runs.some(
        (run) => run.status === 'queued' || run.status === 'running',
      );
      return hasActive ? ACTIVE_WORKFLOW_POLL_MS : IDLE_DISCOVERY_POLL_MS;
    },
  });
}

export function useCancelWorkflowRun() {
  const queryClient = useQueryClient();

  return useMutation<WorkflowRunCancelResponse, Error, string>({
    mutationFn: (runId) => workflowsApi.cancelRun(runId),
    retry: false,
    onSuccess: async (result) => {
      await cacheInvalidation.afterWorkflowRunChange(queryClient, result.runId);
    },
  });
}
