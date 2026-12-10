import { useQuery } from '@tanstack/react-query';
import { healthApi, isApiError } from '../api';
import { queryKeys } from '../lib/queryKeys';
import type { HealthResponse } from '../types/api';

export type BackendConnectionState =
  | 'checking'
  | 'connected'
  | 'disconnected'
  | 'unexpected_error';

export interface BackendHealthResult {
  connectionState: BackendConnectionState;
  data?: HealthResponse;
  latencyMs: number | null;
  errorMessage: string | null;
  errorCode: string | null;
  isFetching: boolean;
  refetch: () => void;
}

interface HealthCheckPayload {
  health: HealthResponse;
  latencyMs: number;
}

export function useBackendHealth(): BackendHealthResult {
  const query = useQuery<HealthCheckPayload, Error>({
    queryKey: queryKeys.health.status(),
    queryFn: async ({ signal }) => {
      const started = performance.now();
      const health = await healthApi.check(signal);
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      return { health, latencyMs };
    },
    retry: false,
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });

  let connectionState: BackendConnectionState = 'checking';
  let errorMessage: string | null = null;
  let errorCode: string | null = null;

  if (query.isPending) {
    connectionState = 'checking';
  } else if (query.isError) {
    const err = query.error;
    if (isApiError(err)) {
      errorMessage = err.message;
      errorCode = err.code;
      connectionState =
        err.isNetworkError || err.isTimeout ? 'disconnected' : 'unexpected_error';
    } else {
      errorMessage = err.message || 'Unexpected health check failure.';
      errorCode = 'UNEXPECTED_ERROR';
      connectionState = 'unexpected_error';
    }
  } else if (query.data) {
    if (query.data.health.status === 'ok') {
      connectionState = 'connected';
    } else {
      connectionState = 'unexpected_error';
      errorCode = 'UNEXPECTED_HEALTH_STATUS';
      errorMessage = `Backend reported status "${query.data.health.status}".`;
    }
  }

  return {
    connectionState,
    data: query.data?.health,
    latencyMs: query.data?.latencyMs ?? null,
    errorMessage,
    errorCode,
    isFetching: query.isFetching,
    refetch: () => {
      void query.refetch();
    },
  };
}
