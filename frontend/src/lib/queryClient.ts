import { QueryClient } from '@tanstack/react-query';
import { isApiError } from '../api/client';

function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) {
    return false;
  }
  if (isApiError(error)) {
    // Never retry client validation errors, cancellations, or missing resources.
    if (error.isAborted || (error.status >= 400 && error.status < 500)) {
      return false;
    }
  }
  return true;
}

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        retry: shouldRetryQuery,
      },
      mutations: {
        // Never retry mutations automatically so AI/DB POST operations do not duplicate quota usage.
        retry: false,
      },
    },
  });
}

export const appQueryClient = createAppQueryClient();
