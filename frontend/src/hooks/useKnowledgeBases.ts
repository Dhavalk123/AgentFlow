import { useMemo } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { knowledgeBasesApi } from '../api';
import { cacheInvalidation, queryKeys } from '../lib/queryKeys';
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
} from '../types/api';

export function useKnowledgeBases() {
  const query = useQuery<KnowledgeBaseListResponse, Error>({
    queryKey: queryKeys.knowledgeBases.lists(),
    queryFn: ({ signal }) => knowledgeBasesApi.list(signal),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  const knowledgeBases = query.data?.knowledgeBases ?? [];

  const knowledgeBaseMap = useMemo(() => {
    const map = new Map<string, KnowledgeBaseResponse>();
    for (const kb of knowledgeBases) {
      map.set(kb.id, kb);
    }
    return map;
  }, [knowledgeBases]);

  return {
    ...query,
    knowledgeBases,
    knowledgeBaseMap,
  };
}

export function useKnowledgeBaseDetail(kbId: string | undefined) {
  return useQuery<KnowledgeBaseResponse, Error>({
    queryKey: queryKeys.knowledgeBases.detail(kbId ?? ''),
    queryFn: ({ signal }) => knowledgeBasesApi.get(kbId!, signal),
    enabled: Boolean(kbId),
    staleTime: 30_000,
  });
}

export function useKnowledgeBaseDocuments(kbId: string | undefined) {
  return useQuery<KnowledgeBaseDocumentListResponse, Error>({
    queryKey: queryKeys.knowledgeBases.documents(kbId ?? ''),
    queryFn: ({ signal }) => knowledgeBasesApi.listDocuments(kbId!, signal),
    enabled: Boolean(kbId),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useCreateKnowledgeBase() {
  const queryClient = useQueryClient();

  return useMutation<KnowledgeBaseResponse, Error, KnowledgeBaseCreateRequest>({
    mutationFn: (payload) => knowledgeBasesApi.create(payload),
    retry: false,
    onSuccess: async () => {
      await cacheInvalidation.afterKnowledgeBaseChange(queryClient);
    },
  });
}

export function useDeleteKnowledgeBase() {
  const queryClient = useQueryClient();

  return useMutation<DeleteResourceResponse, Error, string>({
    mutationFn: (kbId) => knowledgeBasesApi.delete(kbId),
    retry: false,
    onSuccess: async (res) => {
      queryClient.removeQueries({
        queryKey: queryKeys.knowledgeBases.detail(res.id),
      });
      await cacheInvalidation.afterKnowledgeBaseChange(queryClient);
    },
  });
}

export function useIngestKnowledgeBaseDocument(kbId: string) {
  const queryClient = useQueryClient();

  return useMutation<KnowledgeBaseIngestResponse, Error, DocumentProcessUploadParams>({
    mutationFn: (params) => knowledgeBasesApi.ingestDocument(kbId, params),
    retry: false,
    onSuccess: async () => {
      await cacheInvalidation.afterKnowledgeBaseChange(queryClient, kbId);
    },
  });
}

export function useDeleteKnowledgeBaseDocument(kbId: string) {
  const queryClient = useQueryClient();

  return useMutation<KnowledgeBaseDocumentDeleteResponse, Error, string>({
    mutationFn: (documentId) => knowledgeBasesApi.deleteDocument(kbId, documentId),
    retry: false,
    onSuccess: async () => {
      await cacheInvalidation.afterKnowledgeBaseChange(queryClient, kbId);
    },
  });
}

export function useSearchKnowledgeBase(kbId: string) {
  return useMutation<KnowledgeBaseSearchResponse, Error, KnowledgeBaseSearchRequest>({
    mutationFn: (payload) => knowledgeBasesApi.search(kbId, payload),
    retry: false,
  });
}

export function useAskKnowledgeBase(kbId: string) {
  const queryClient = useQueryClient();

  return useMutation<KnowledgeBaseAskResponse, Error, KnowledgeBaseAskRequest>({
    mutationFn: (payload) => knowledgeBasesApi.ask(kbId, payload),
    retry: false,
    onSuccess: async () => {
      // Backend tracks /api/knowledge-bases/{id}/ask in unified execution history & stats.
      await cacheInvalidation.afterExecution(queryClient);
    },
  });
}
