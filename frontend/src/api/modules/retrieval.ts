import { apiClient } from '../client';
import { API_TIMEOUTS } from '../config';
import type {
  GenerateEmbeddingRequest,
  GenerateEmbeddingResponse,
  RagAskRequest,
  RagAskResponse,
  RetrievalSearchRequest,
  RetrievalSearchResponse,
} from '../../types/api';

export const retrievalApi = {
  generateEmbedding: (payload: GenerateEmbeddingRequest, signal?: AbortSignal) =>
    apiClient.post<GenerateEmbeddingResponse>('/api/embeddings/generate', payload, {
      signal,
      timeoutMs: API_TIMEOUTS.longRunningMs,
    }),

  search: (payload: RetrievalSearchRequest, signal?: AbortSignal) =>
    apiClient.post<RetrievalSearchResponse>('/api/retrieval/search', payload, {
      signal,
      timeoutMs: API_TIMEOUTS.longRunningMs,
    }),

  askRag: (payload: RagAskRequest, signal?: AbortSignal) =>
    apiClient.post<RagAskResponse>('/api/rag/ask', payload, {
      signal,
      timeoutMs: API_TIMEOUTS.longRunningMs,
    }),
};
