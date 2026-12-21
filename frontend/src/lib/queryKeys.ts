import type { QueryClient } from '@tanstack/react-query';
import { isWorkflowRunTerminal } from '../api/modules/workflows';
import type {
  ExecutionListParams,
  ExecutionStatsParams,
  WorkflowRunListParams,
  WorkflowRunStatus,
} from '../types/api';

export const WORKFLOW_RUN_POLL_INTERVAL_MS = 2_000;

export function getWorkflowRunRefetchInterval(
  status: WorkflowRunStatus | undefined,
): number | false {
  if (!status || isWorkflowRunTerminal(status)) {
    return false;
  }
  return WORKFLOW_RUN_POLL_INTERVAL_MS;
}

export const queryKeys = {
  health: {
    all: ['health'] as const,
    status: () => [...queryKeys.health.all, 'status'] as const,
  },
  prompts: {
    all: ['prompts'] as const,
    templates: () => [...queryKeys.prompts.all, 'templates'] as const,
  },
  tools: {
    all: ['tools'] as const,
    list: () => [...queryKeys.tools.all, 'list'] as const,
  },
  knowledgeBases: {
    all: ['knowledge-bases'] as const,
    lists: () => [...queryKeys.knowledgeBases.all, 'list'] as const,
    detail: (kbId: string) => [...queryKeys.knowledgeBases.all, 'detail', kbId] as const,
    documents: (kbId: string) =>
      [...queryKeys.knowledgeBases.all, 'detail', kbId, 'documents'] as const,
  },
  agentTeams: {
    all: ['agent-teams'] as const,
    templates: () => [...queryKeys.agentTeams.all, 'templates'] as const,
    saved: () => [...queryKeys.agentTeams.all, 'saved'] as const,
  },
  workflows: {
    all: ['workflows'] as const,
    templates: () => [...queryKeys.workflows.all, 'templates'] as const,
    saved: () => [...queryKeys.workflows.all, 'saved'] as const,
    runs: (params?: WorkflowRunListParams) =>
      [...queryKeys.workflows.all, 'runs', params ?? {}] as const,
    runDetail: (runId: string) =>
      [...queryKeys.workflows.all, 'runs', 'detail', runId] as const,
    runSteps: (runId: string) =>
      [...queryKeys.workflows.all, 'runs', 'steps', runId] as const,
  },
  executions: {
    all: ['executions'] as const,
    lists: (params?: ExecutionListParams) =>
      [...queryKeys.executions.all, 'list', params ?? {}] as const,
    stats: (params?: ExecutionStatsParams) =>
      [...queryKeys.executions.all, 'stats', params ?? {}] as const,
    detail: (executionId: string) =>
      [...queryKeys.executions.all, 'detail', executionId] as const,
  },
} as const;

export const cacheInvalidation = {
  afterKnowledgeBaseChange: async (queryClient: QueryClient, kbId?: string) => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.knowledgeBases.all });
    if (kbId) {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.knowledgeBases.documents(kbId),
      });
    }
  },

  afterWorkflowRunChange: async (queryClient: QueryClient, runId?: string) => {
    await queryClient.invalidateQueries({ queryKey: [...queryKeys.workflows.all, 'runs'] });
    if (runId) {
      await queryClient.invalidateQueries({ queryKey: queryKeys.workflows.runDetail(runId) });
      await queryClient.invalidateQueries({ queryKey: queryKeys.workflows.runSteps(runId) });
    }
    await queryClient.invalidateQueries({ queryKey: queryKeys.executions.all });
  },

  afterExecution: async (queryClient: QueryClient) => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.executions.all });
  },

  afterSavedWorkflowChange: async (queryClient: QueryClient) => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.workflows.saved() });
  },

  afterSavedAgentTeamChange: async (queryClient: QueryClient) => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.agentTeams.saved() });
  },
};
