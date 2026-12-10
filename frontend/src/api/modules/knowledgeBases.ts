import { apiClient } from '../client';
import { API_TIMEOUTS } from '../config';
import type {
  DeleteResourceResponse,
  DocumentProcessUploadParams,
  KnowledgeBaseAskRequest,
  KnowledgeBaseAskResponse,
  KnowledgeBaseCreateRequest,
  KnowledgeBaseDocumentDeleteResponse,
  KnowledgeBaseDocumentListResponse,
  KnowledgeBaseIngestResponse,
  KnowledgeBaseListResponse,
  KnowledgeBaseResponse,
  KnowledgeBaseSearchRequest,
  KnowledgeBaseSearchResponse,
} from '../../types/api';

export const knowledgeBasesApi = {
  list: (signal?: AbortSignal) =>
    apiClient.get<KnowledgeBaseListResponse>('/api/knowledge-bases', { signal }),

  get: (kbId: string, signal?: AbortSignal) =>
    apiClient.get<KnowledgeBaseResponse>(
      `/api/knowledge-bases/${encodeURIComponent(kbId)}`,
      { signal },
    ),

  create: (payload: KnowledgeBaseCreateRequest, signal?: AbortSignal) =>
    apiClient.post<KnowledgeBaseResponse>('/api/knowledge-bases', payload, { signal }),

  delete: (kbId: string, signal?: AbortSignal) =>
    apiClient.delete<DeleteResourceResponse>(
      `/api/knowledge-bases/${encodeURIComponent(kbId)}`,
      { signal },
    ),

  listDocuments: (kbId: string, signal?: AbortSignal) =>
    apiClient.get<KnowledgeBaseDocumentListResponse>(
      `/api/knowledge-bases/${encodeURIComponent(kbId)}/documents`,
      { signal },
    ),

  ingestDocument: (
    kbId: string,
    params: DocumentProcessUploadParams,
    signal?: AbortSignal,
  ) => {
    const formData = new FormData();
    formData.append('file', params.file);
    if (params.chunkSize !== undefined) {
      formData.append('chunkSize', String(params.chunkSize));
    }
    if (params.overlap !== undefined) {
      formData.append('overlap', String(params.overlap));
    }
    return apiClient.postForm<KnowledgeBaseIngestResponse>(
      `/api/knowledge-bases/${encodeURIComponent(kbId)}/documents`,
      formData,
      {
        signal,
        timeoutMs: API_TIMEOUTS.longRunningMs,
      },
    );
  },

  deleteDocument: (kbId: string, documentId: string, signal?: AbortSignal) =>
    apiClient.delete<KnowledgeBaseDocumentDeleteResponse>(
      `/api/knowledge-bases/${encodeURIComponent(kbId)}/documents/${encodeURIComponent(documentId)}`,
      { signal },
    ),

  search: (kbId: string, payload: KnowledgeBaseSearchRequest, signal?: AbortSignal) =>
    apiClient.post<KnowledgeBaseSearchResponse>(
      `/api/knowledge-bases/${encodeURIComponent(kbId)}/search`,
      payload,
      {
        signal,
        timeoutMs: API_TIMEOUTS.longRunningMs,
      },
    ),

  ask: (kbId: string, payload: KnowledgeBaseAskRequest, signal?: AbortSignal) =>
    apiClient.post<KnowledgeBaseAskResponse>(
      `/api/knowledge-bases/${encodeURIComponent(kbId)}/ask`,
      payload,
      {
        signal,
        timeoutMs: API_TIMEOUTS.longRunningMs,
      },
    ),
};
