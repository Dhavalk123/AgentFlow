import { apiClient } from '../client';
import { API_TIMEOUTS } from '../config';
import type {
  ExtractRequest,
  ExtractResponse,
  SummarizeRequest,
  SummarizeResponse,
} from '../../types/api';

export const textApi = {
  summarize: (payload: SummarizeRequest, signal?: AbortSignal) =>
    apiClient.post<SummarizeResponse>('/api/summarize', payload, {
      signal,
      timeoutMs: API_TIMEOUTS.longRunningMs,
    }),

  extract: (payload: ExtractRequest, signal?: AbortSignal) =>
    apiClient.post<ExtractResponse>('/api/extract', payload, {
      signal,
      timeoutMs: API_TIMEOUTS.longRunningMs,
    }),
};
