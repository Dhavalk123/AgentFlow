import { apiClient } from '../client';
import { API_TIMEOUTS } from '../config';
import type {
  AgentRunRequest,
  AgentRunResponse,
  AgentTeamDefinitionSchema,
  AgentTeamRunRequest,
  AgentTeamRunResponse,
  AgentTeamTemplateListResponse,
  AgentTeamValidateResponse,
} from '../../types/api';

export const agentsApi = {
  run: (payload: AgentRunRequest, signal?: AbortSignal) =>
    apiClient.post<AgentRunResponse>('/api/agents/run', payload, {
      signal,
      timeoutMs: API_TIMEOUTS.longRunningMs,
    }),
};

export const agentTeamsApi = {
  listTemplates: (signal?: AbortSignal) =>
    apiClient.get<AgentTeamTemplateListResponse>('/api/agent-teams/templates', { signal }),

  validate: (payload: AgentTeamDefinitionSchema, signal?: AbortSignal) =>
    apiClient.post<AgentTeamValidateResponse>('/api/agent-teams/validate', payload, {
      signal,
    }),

  run: (payload: AgentTeamRunRequest, signal?: AbortSignal) =>
    apiClient.post<AgentTeamRunResponse>('/api/agent-teams/run', payload, {
      signal,
      timeoutMs: API_TIMEOUTS.longRunningMs,
    }),
};
