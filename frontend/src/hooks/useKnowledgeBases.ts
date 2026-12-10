import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { knowledgeBasesApi } from '../api';
import { queryKeys } from '../lib/queryKeys';
import type { KnowledgeBaseListResponse, KnowledgeBaseResponse } from '../types/api';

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
