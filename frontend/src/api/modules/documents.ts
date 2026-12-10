import { apiClient } from '../client';
import type {
  ChunkDocumentRequest,
  ChunkDocumentResponse,
  DocumentProcessResponse,
  DocumentProcessUploadParams,
} from '../../types/api';

export const documentsApi = {
  process: (params: DocumentProcessUploadParams, signal?: AbortSignal) => {
    const formData = new FormData();
    formData.append('file', params.file);
    if (params.chunkSize !== undefined) {
      formData.append('chunkSize', String(params.chunkSize));
    }
    if (params.overlap !== undefined) {
      formData.append('overlap', String(params.overlap));
    }
    return apiClient.postForm<DocumentProcessResponse>('/api/documents/process', formData, {
      signal,
    });
  },

  chunk: (payload: ChunkDocumentRequest, signal?: AbortSignal) =>
    apiClient.post<ChunkDocumentResponse>('/api/documents/chunk', payload, { signal }),
};
