import { apiClient } from '../client';
import { API_TIMEOUTS } from '../config';
import type { HealthResponse } from '../../types/api';

export const healthApi = {
  check: (signal?: AbortSignal) =>
    apiClient.get<HealthResponse>('/api/health', {
      signal,
      timeoutMs: API_TIMEOUTS.healthCheckMs,
    }),
};
