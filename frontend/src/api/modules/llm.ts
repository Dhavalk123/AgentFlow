import { apiClient } from '../client';
import { API_TIMEOUTS } from '../config';
import type {
  GenerateTextRequest,
  GenerateTextResponse,
  PromptTemplatesListResponse,
  RenderPromptRequest,
  RenderPromptResponse,
} from '../../types/api';

export const llmApi = {
  generate: (payload: GenerateTextRequest, signal?: AbortSignal) =>
    apiClient.post<GenerateTextResponse>('/api/llm/generate', payload, {
      signal,
      timeoutMs: API_TIMEOUTS.longRunningMs,
    }),
};

export const promptsApi = {
  listTemplates: (signal?: AbortSignal) =>
    apiClient.get<PromptTemplatesListResponse>('/api/prompts/templates', { signal }),

  render: (payload: RenderPromptRequest, signal?: AbortSignal) =>
    apiClient.post<RenderPromptResponse>('/api/prompts/render', payload, { signal }),
};
