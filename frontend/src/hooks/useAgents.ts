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
