import { useEffect, useRef } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { isWorkflowRunTerminal, workflowsApi } from '../api/modules/workflows';
import {
  cacheInvalidation,
  getWorkflowRunRefetchInterval,
  queryKeys,
} from '../lib/queryKeys';
import type {
  DeleteResourceResponse,
  SavedWorkflowListResponse,
  SavedWorkflowResponse,
  SavedWorkflowSaveRequest,
  WorkflowDefinitionSchema,
  WorkflowRunDetailResponse,
  WorkflowRunRequest,
  WorkflowRunResponse,
  WorkflowRunStepListResponse,
  WorkflowRunSubmitResponse,
  WorkflowTemplateListResponse,
  WorkflowValidateResponse,
} from '../types/api';

export function useWorkflowTemplates() {
  return useQuery<WorkflowTemplateListResponse, Error>({
    queryKey: queryKeys.workflows.templates(),
    queryFn: ({ signal }) => workflowsApi.listTemplates(signal),
    staleTime: 10 * 60_000,
  });
}

export function useSavedWorkflows(enabled = true) {
  return useQuery<SavedWorkflowListResponse, Error>({
    queryKey: queryKeys.workflows.saved(),
    queryFn: ({ signal }) => workflowsApi.listSaved(signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useSaveWorkflowToAccount() {
  const queryClient = useQueryClient();
  return useMutation<SavedWorkflowResponse, Error, SavedWorkflowSaveRequest>({
    mutationFn: (payload) => workflowsApi.createSaved(payload),
    onSuccess: async () => {
      await cacheInvalidation.afterSavedWorkflowChange(queryClient);
    },
  });
}

export function useUpdateSavedWorkflowInAccount() {
  const queryClient = useQueryClient();
  return useMutation<
    SavedWorkflowResponse,
    Error,
    { savedId: string; payload: SavedWorkflowSaveRequest }
  >({
    mutationFn: ({ savedId, payload }) => workflowsApi.updateSaved(savedId, payload),
    onSuccess: async () => {
      await cacheInvalidation.afterSavedWorkflowChange(queryClient);
    },
  });
}

export function useDeleteSavedWorkflowInAccount() {
  const queryClient = useQueryClient();
  return useMutation<DeleteResourceResponse, Error, string>({
    mutationFn: (savedId) => workflowsApi.deleteSaved(savedId),
    onSuccess: async () => {
      await cacheInvalidation.afterSavedWorkflowChange(queryClient);
    },
  });
}

export function useValidateWorkflow() {
  return useMutation<WorkflowValidateResponse, Error, WorkflowDefinitionSchema>({
    mutationFn: (definition) => workflowsApi.validate(definition),
    retry: false,
  });
}

export function useRunWorkflowSync() {
  const queryClient = useQueryClient();

  return useMutation<
    WorkflowRunResponse,
    Error,
    { payload: WorkflowRunRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ payload, signal }) => workflowsApi.runSync(payload, signal),
    retry: false,
    onSettled: async () => {
      await cacheInvalidation.afterExecution(queryClient);
    },
  });
}

export function useSubmitWorkflowRun() {
  const queryClient = useQueryClient();

  return useMutation<WorkflowRunSubmitResponse, Error, WorkflowRunRequest>({
    mutationFn: (payload) => workflowsApi.submitRun(payload),
    retry: false,
    onSuccess: async (data) => {
      await cacheInvalidation.afterWorkflowRunChange(queryClient, data.runId);
    },
  });
}

export function useWorkflowRunDetail(runId: string) {
  const queryClient = useQueryClient();
  const prevStatusRef = useRef<string | undefined>(undefined);

  const query = useQuery<WorkflowRunDetailResponse, Error>({
    queryKey: queryKeys.workflows.runDetail(runId),
    queryFn: ({ signal }) => workflowsApi.getRun(runId, signal),
    enabled: Boolean(runId),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => {
      // Stop polling immediately on terminal status OR persistent query failure
      if (q.state.status === 'error') {
        return false;
      }
      return getWorkflowRunRefetchInterval(q.state.data?.status);
    },
  });

  const currentStatus = query.data?.status;
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = currentStatus;
    if (
      currentStatus &&
      isWorkflowRunTerminal(currentStatus) &&
      prev !== currentStatus
    ) {
      // Refresh dashboard KPIs, activity ledger, and active runs when transitioning to terminal
      void cacheInvalidation.afterWorkflowRunChange(queryClient, runId);
    }
  }, [currentStatus, queryClient, runId]);

  return query;
}

export function useWorkflowRunSteps(
  runId: string,
  runStatus?: WorkflowRunDetailResponse['status'],
) {
  return useQuery<WorkflowRunStepListResponse, Error>({
    queryKey: queryKeys.workflows.runSteps(runId),
    queryFn: ({ signal }) => workflowsApi.getRunSteps(runId, signal),
    enabled: Boolean(runId),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => {
      if (q.state.status === 'error') {
        return false;
      }
      return getWorkflowRunRefetchInterval(runStatus);
    },
  });
}
