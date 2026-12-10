import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiClient, buildApiUrl } from '../client';

describe('apiClient & error handling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('serializes query parameters omitting empty, null, and undefined values', () => {
    expect(
      buildApiUrl('/api/executions', {
        limit: 20,
        offset: 0,
        executionType: '',
        status: undefined,
        knowledgeBaseId: null,
      }),
    ).toBe('/api/executions?limit=20&offset=0');
  });

  it('preserves structured backend error codes and partial execution payloads', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: 'Database unavailable.',
          code: 'DATABASE_UNAVAILABLE',
          execution: { stepsExecuted: 1 },
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(apiClient.get('/api/executions')).rejects.toMatchObject({
      name: 'ApiError',
      status: 503,
      code: 'DATABASE_UNAVAILABLE',
      message: 'Database unavailable.',
      partialExecution: { stepsExecuted: 1 },
    });
  });

  it('detects non-JSON Vite 502 proxy errors as PROXY_UNREACHABLE network errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('', { status: 502, headers: { 'Content-Type': 'text/plain' } }),
    );

    let caught: unknown;
    try {
      await apiClient.get('/api/health');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({
      status: 502,
      code: 'PROXY_UNREACHABLE',
      isNetworkError: true,
    });
  });

  it('maps fetch rejection into NETWORK_ERROR', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(apiClient.get('/api/executions/stats')).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
      isNetworkError: true,
    });
  });
});
