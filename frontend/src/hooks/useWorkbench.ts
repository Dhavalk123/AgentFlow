import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  documentsApi,
  llmApi,
  promptsApi,
  retrievalApi,
  textApi,
} from '../api';
import { cacheInvalidation, queryKeys } from '../lib/queryKeys';
import type {
  ChunkDocumentRequest,
  ChunkDocumentResponse,
  DocumentProcessResponse,
  DocumentProcessUploadParams,
  ExtractRequest,
  ExtractResponse,
  GenerateEmbeddingRequest,
  GenerateEmbeddingResponse,
  GenerateTextRequest,
  GenerateTextResponse,
  PromptTemplatesListResponse,
  RagAskRequest,
  RagAskResponse,
  RenderPromptRequest,
  RenderPromptResponse,
  RetrievalSearchRequest,
  RetrievalSearchResponse,
  SummarizeRequest,
  SummarizeResponse,
} from '../types/api';

export function usePromptTemplates() {
  return useQuery<PromptTemplatesListResponse, Error>({
    queryKey: queryKeys.prompts.templates(),
    queryFn: ({ signal }) => promptsApi.listTemplates(signal),
    staleTime: 10 * 60_000,
  });
}

export function useRenderPrompt() {
  return useMutation<RenderPromptResponse, Error, RenderPromptRequest>({
    mutationFn: (payload) => promptsApi.render(payload),
    retry: false,
  });
}

export function useGenerateText() {
  const queryClient = useQueryClient();

  return useMutation<
    GenerateTextResponse,
    Error,
    { payload: GenerateTextRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ payload, signal }) => llmApi.generate(payload, signal),
    retry: false,
    onSettled: async () => {
      await cacheInvalidation.afterExecution(queryClient);
    },
  });
}

export function useSummarizeText() {
  const queryClient = useQueryClient();

  return useMutation<
    SummarizeResponse,
    Error,
    { payload: SummarizeRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ payload, signal }) => textApi.summarize(payload, signal),
    retry: false,
    onSettled: async () => {
      await cacheInvalidation.afterExecution(queryClient);
    },
  });
}

export function useExtractStructuredData() {
  const queryClient = useQueryClient();

  return useMutation<
    ExtractResponse,
    Error,
    { payload: ExtractRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ payload, signal }) => textApi.extract(payload, signal),
    retry: false,
    onSettled: async () => {
      await cacheInvalidation.afterExecution(queryClient);
    },
  });
}

export function useProcessDocument() {
  return useMutation<
    DocumentProcessResponse,
    Error,
    { params: DocumentProcessUploadParams; signal?: AbortSignal }
  >({
    mutationFn: ({ params, signal }) => documentsApi.process(params, signal),
    retry: false,
  });
}

export function useChunkText() {
  return useMutation<ChunkDocumentResponse, Error, ChunkDocumentRequest>({
    mutationFn: (payload) => documentsApi.chunk(payload),
    retry: false,
  });
}

export function useGenerateEmbedding() {
  return useMutation<
    GenerateEmbeddingResponse,
    Error,
    { payload: GenerateEmbeddingRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ payload, signal }) => retrievalApi.generateEmbedding(payload, signal),
    retry: false,
  });
}

export function useRetrievalSearch() {
  return useMutation<
    RetrievalSearchResponse,
    Error,
    { payload: RetrievalSearchRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ payload, signal }) => retrievalApi.search(payload, signal),
    retry: false,
  });
}

export function useAskStandaloneRag() {
  const queryClient = useQueryClient();

  return useMutation<
    RagAskResponse,
    Error,
    { payload: RagAskRequest; signal?: AbortSignal }
  >({
    mutationFn: ({ payload, signal }) => retrievalApi.askRag(payload, signal),
    retry: false,
    onSettled: async () => {
      await cacheInvalidation.afterExecution(queryClient);
    },
  });
}
