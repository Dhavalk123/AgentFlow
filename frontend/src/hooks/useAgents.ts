import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { agentsApi, agentTeamsApi, toolsApi } from '../api';
import { cacheInvalidation, queryKeys } from '../lib/queryKeys';
import type {
  AgentRunRequest,
  AgentRunResponse,
  AgentTeamDefinitionSchema,
  AgentTeamRunRequest,
  AgentTeamRunResponse,
  AgentTeamTemplateListResponse,
  AgentTeamValidateResponse,
  DeleteResourceResponse,
  SavedAgentTeamListResponse,
  SavedAgentTeamResponse,
  SavedAgentTeamSaveRequest,
  ToolListResponse,
} from '../types/api';

export function useTools() {
  return useQuery<ToolListResponse, Error>({
    queryKey: queryKeys.tools.list(),
    queryFn: ({ signal }) => toolsApi.list(signal),
    staleTime: 10 * 60_000,
  });
}

export function useAgentTeamTemplates() {
  return useQuery<AgentTeamTemplateListResponse, Error>({
    queryKey: queryKeys.agentTeams.templates(),
    queryFn: ({ signal }) => agentTeamsApi.listTemplates(signal),
    staleTime: 10 * 60_000,
  });
}

export function useSavedAgentTeams(enabled = true) {
  return useQuery<SavedAgentTeamListResponse, Error>({
    queryKey: queryKeys.agentTeams.saved(),
    queryFn: ({ signal }) => agentTeamsApi.listSaved(signal),
    enabled,
    staleTime: 30_000,
  });
}

export function useSaveAgentTeamToAccount() {
  const queryClient = useQueryClient();
  return useMutation<SavedAgentTeamResponse, Error, SavedAgentTeamSaveRequest>({
    mutationFn: (payload) => agentTeamsApi.createSaved(payload),
    onSuccess: async () => {
      await cacheInvalidation.afterSavedAgentTeamChange(queryClient);
    },
  });
}

export function useUpdateSavedAgentTeamInAccount() {
  const queryClient = useQueryClient();
  return useMutation<
    SavedAgentTeamResponse,
    Error,
    { savedId: string; payload: SavedAgentTeamSaveRequest }
  >({
    mutationFn: ({ savedId, payload }) => agentTeamsApi.updateSaved(savedId, payload),
    onSuccess: async () => {
      await cacheInvalidation.afterSavedAgentTeamChange(queryClient);
    },
  });
}

export function useDeleteSavedAgentTeamInAccount() {
  const queryClient = useQueryClient();
  return useMutation<DeleteResourceResponse, Error, string>({
    mutationFn: (savedId) => agentTeamsApi.deleteSaved(savedId),
    onSuccess: async () => {
      await cacheInvalidation.afterSavedAgentTeamChange(queryClient);
    },
  });
}

export function useValidateAgentTeam() {
  return useMutation<AgentTeamValidateResponse, Error, AgentTeamDefinitionSchema>({
    mutationFn: (team) => agentTeamsApi.validate(team),
    retry: false,
  });
}

export function useRunSingleAgent() {
  const queryClient = useQueryClient();

  return useMutation<
    AgentRunResponse,
    Error,
    { payload: AgentRunRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ payload, signal }) => agentsApi.run(payload, signal),
    retry: false,
    onSettled: async () => {
      await cacheInvalidation.afterExecution(queryClient);
    },
  });
}

export function useRunAgentTeam() {
  const queryClient = useQueryClient();

  return useMutation<
    AgentTeamRunResponse,
    Error,
    { payload: AgentTeamRunRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ payload, signal }) => agentTeamsApi.run(payload, signal),
    retry: false,
    onSettled: async () => {
      await cacheInvalidation.afterExecution(queryClient);
    },
  });
}
