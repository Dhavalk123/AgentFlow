import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiClient,
  getAccessToken,
  setAccessToken,
} from '../../api';
import { resetInFlightRefreshForTest } from '../../api/modules/auth';
import { appQueryClient } from '../../lib/queryClient';
import {
  loadSavedTeamsFromStorage,
  saveTeamPresetToStorage,
} from '../../lib/agentUtils';
import {
  clearWorkflowSessionSnapshots,
  getWorkflowSessionSnapshot,
  saveWorkflowSessionSnapshot,
} from '../../lib/workflowSessionStore';
import {
  loadSavedWorkflowsFromStorage,
  saveWorkflowPresetToStorage,
} from '../../lib/workflowUtils';
import { queryKeys } from '../../lib/queryKeys';
import { AuthProvider, useAuth } from '../../context/AuthContext';
import {
  ProtectedRoute,
  PublicOnlyRoute,
  sanitizeRedirectTarget,
} from '../auth/ProtectedRoute';
import { TopHeader } from '../layout/TopHeader';
import { LoginPage } from '../../pages/LoginPage';
import { RegisterPage } from '../../pages/RegisterPage';
import type { AuthTokenResponse, AuthUser } from '../../types/api';

const USER_A: AuthUser = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Alice Engineer',
  email: 'alice@example.com',
  status: 'active',
  createdAt: '2026-12-14T10:00:00.000Z',
  updatedAt: '2026-12-14T10:00:00.000Z',
};

const USER_B: AuthUser = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Bob Builder',
  email: 'bob@example.com',
  status: 'active',
  createdAt: '2026-12-14T10:05:00.000Z',
  updatedAt: '2026-12-14T10:05:00.000Z',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function ProtectedHarness() {
  const { user, logout } = useAuth();
  const location = useLocation();
  return (
    <div>
      <TopHeader onOpenMobileMenu={vi.fn()} />
      <div data-testid="protected-content">
        Workspace for {user?.name} at {location.pathname}
      </div>
      <button type="button" onClick={() => void logout()}>
        Force Logout
      </button>
    </div>
  );
}

describe('Module 14A: Authentication, Route Guards, Refresh & Isolation', () => {
  beforeEach(() => {
    setAccessToken(null);
    resetInFlightRefreshForTest();
    appQueryClient.clear();
    clearWorkflowSessionSnapshots();
    window.localStorage.clear();
    document.cookie = 'agentflow_csrf=; Max-Age=0; path=/';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setAccessToken(null);
    resetInFlightRefreshForTest();
    appQueryClient.clear();
  });

  it('sanitizeRedirectTarget prevents open redirects and preserves safe internal paths', () => {
    expect(sanitizeRedirectTarget('/workflows/runs/123?tab=steps')).toBe(
      '/workflows/runs/123?tab=steps',
    );
    expect(sanitizeRedirectTarget('https://evil.example.com/phish')).toBe('/');
    expect(sanitizeRedirectTarget('//evil.example.com')).toBe('/');
    expect(sanitizeRedirectTarget('/\\evil.example.com')).toBe('/');
    expect(sanitizeRedirectTarget('/login')).toBe('/');
    expect(sanitizeRedirectTarget('/register?next=/')).toBe('/');
    expect(sanitizeRedirectTarget(null)).toBe('/');
  });

  it('shows restoring state without flashing protected UI, then redirects to /login preserving destination', async () => {
    document.cookie = 'agentflow_csrf=stale-boot-csrf; path=/';
    let resolveRefresh!: (resp: Response) => void;
    const refreshDeferred = new Promise<Response>((resolve) => {
      resolveRefresh = resolve;
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/refresh')) {
        return refreshDeferred;
      }
      if (url.endsWith('/api/health')) {
        return Promise.resolve(
          jsonResponse({ status: 'ok', message: 'healthy', timestamp: '2026-12-14T10:00:00Z' }),
        );
      }
      return Promise.resolve(jsonResponse({ error: 'Unauthorized', code: 'AUTHENTICATION_REQUIRED' }, 401));
    });

    render(
      <QueryClientProvider client={appQueryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/workflows']}>
            <Routes>
              <Route
                path="/login"
                element={
                  <PublicOnlyRoute>
                    <LoginPage />
                  </PublicOnlyRoute>
                }
              />
              <Route
                path="/workflows"
                element={
                  <ProtectedRoute>
                    <ProtectedHarness />
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText(/checking workspace session/i)).toBeInTheDocument();
    expect(screen.queryByTestId('protected-content')).not.toBeInTheDocument();

    resolveRefresh(
      jsonResponse({ error: 'Missing refresh session', code: 'INVALID_REFRESH_TOKEN' }, 401),
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to agentflow/i })).toBeInTheDocument();
    });
    expect(screen.queryByTestId('protected-content')).not.toBeInTheDocument();
  });

  it('validates login and registration forms, toggles password visibility, and authenticates without localStorage tokens', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/refresh')) {
        return Promise.resolve(
          jsonResponse({ error: 'Missing refresh', code: 'INVALID_REFRESH_TOKEN' }, 401),
        );
      }
      if (url.endsWith('/api/auth/login')) {
        return Promise.resolve(
          jsonResponse({ error: 'Invalid email or password.', code: 'INVALID_CREDENTIALS' }, 401),
        );
      }
      if (url.endsWith('/api/auth/register')) {
        return Promise.resolve(
          jsonResponse(
            {
              user: USER_A,
              accessToken: 'jwt-access-token-alice',
              tokenType: 'bearer',
              expiresIn: 900,
            } satisfies AuthTokenResponse,
            201,
          ),
        );
      }
      return Promise.resolve(
        jsonResponse({ status: 'ok', message: 'healthy', timestamp: '2026-12-14T10:00:00Z' }),
      );
    });

    render(
      <QueryClientProvider client={appQueryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/login']}>
            <Routes>
              <Route
                path="/login"
                element={
                  <PublicOnlyRoute>
                    <LoginPage />
                  </PublicOnlyRoute>
                }
              />
              <Route
                path="/register"
                element={
                  <PublicOnlyRoute>
                    <RegisterPage />
                  </PublicOnlyRoute>
                }
              />
              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <ProtectedHarness />
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to agentflow/i })).toBeInTheDocument();
    });

    // No fake third-party login or forgot-password placeholders exist
    expect(screen.queryByText(/continue with google/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/forgot password/i)).not.toBeInTheDocument();

    // Password toggle
    const pwInput = screen.getByLabelText(/^password$/i) as HTMLInputElement;
    expect(pwInput.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: /show password/i }));
    expect(pwInput.type).toBe('text');

    // Invalid email validation
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'bad' } });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/valid email address/i);

    // Server error feedback on bad credentials
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.change(pwInput, { target: { value: 'WrongPassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password.');
    });

    // Navigate to Register page and test validation + registration success
    fireEvent.click(screen.getByRole('link', { name: /create an account/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /create your account/i })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Alice Engineer' } });
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'ALICE@Example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'short' } });
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/at least 8 characters/i);

    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByTestId('protected-content')).toHaveTextContent(
        'Workspace for Alice Engineer at /',
      );
    });

    // Access token lives strictly in memory, never localStorage
    expect(getAccessToken()).toBe('jwt-access-token-alice');
    expect(JSON.stringify(window.localStorage)).not.toContain('jwt-access-token-alice');
    expect(fetchMock).toHaveBeenCalled();
  });

  it('coordinates concurrent 401 responses into one single-flight refresh with X-CSRF-Token and retries safely', async () => {
    document.cookie = 'agentflow_csrf=csrf-token-value-123; path=/';
    setAccessToken('expired-jwt-token');

    let kbCalls = 0;
    let execCalls = 0;
    let refreshCalls = 0;
    let seenCsrfHeader = '';
    let seenRetryAuthHeader = '';

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.endsWith('/api/auth/refresh')) {
        refreshCalls += 1;
        seenCsrfHeader = headers['X-CSRF-Token'] ?? '';
        // Wait briefly so both concurrent 401 callers join the exact same in-flight promise
        return new Promise((resolve) =>
          setTimeout(() => {
            resolve(
              jsonResponse({
                user: USER_A,
                accessToken: 'fresh-jwt-token-456',
                tokenType: 'bearer',
                expiresIn: 900,
              } satisfies AuthTokenResponse),
            );
          }, 10),
        );
      }

      if (url.endsWith('/api/knowledge-bases')) {
        kbCalls += 1;
        if (headers.Authorization === 'Bearer expired-jwt-token') {
          return Promise.resolve(jsonResponse({ error: 'Expired', code: 'TOKEN_EXPIRED' }, 401));
        }
        seenRetryAuthHeader = headers.Authorization ?? '';
        return Promise.resolve(jsonResponse({ knowledgeBases: [] }));
      }

      if (url.endsWith('/api/executions/stats')) {
        execCalls += 1;
        if (headers.Authorization === 'Bearer expired-jwt-token') {
          return Promise.resolve(jsonResponse({ error: 'Expired', code: 'TOKEN_EXPIRED' }, 401));
        }
        return Promise.resolve(
          jsonResponse({
            totalExecutions: 0,
            successfulExecutions: 0,
            failedExecutions: 0,
            cancelledExecutions: 0,
            inProgressExecutions: 0,
            averageDurationMs: null,
            countsByType: {},
            countsByStatus: {},
          }),
        );
      }

      return Promise.resolve(
        jsonResponse({ status: 'ok', message: 'healthy', timestamp: '2026-12-14T10:00:00Z' }),
      );
    });

    render(
      <QueryClientProvider client={appQueryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <ProtectedHarness />
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('protected-content')).toBeInTheDocument();
    });

    // Reset counter after initial boot restore and put expired token in memory to simulate expiry mid-session
    refreshCalls = 0;
    setAccessToken('expired-jwt-token');

    const [kbResult, statsResult] = await Promise.all([
      apiClient.get('/api/knowledge-bases'),
      apiClient.get('/api/executions/stats'),
    ]);

    expect(kbResult).toEqual({ knowledgeBases: [] });
    expect(statsResult).toMatchObject({ totalExecutions: 0 });
    expect(refreshCalls).toBe(1);
    expect(seenCsrfHeader).toBe('csrf-token-value-123');
    expect(seenRetryAuthHeader).toBe('Bearer fresh-jwt-token-456');
    expect(kbCalls).toBe(2);
    expect(execCalls).toBe(2);
    expect(fetchMock).toHaveBeenCalled();
  });

  it('clears React Query cache, workflow session store, and isolates user localStorage presets on logout and user switch', async () => {
    document.cookie = 'agentflow_csrf=boot-csrf-alice; path=/';
    let activeMockUser: AuthUser = USER_A;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/refresh')) {
        return Promise.resolve(
          jsonResponse({
            user: activeMockUser,
            accessToken: `token-for-${activeMockUser.id}`,
            tokenType: 'bearer',
            expiresIn: 900,
          } satisfies AuthTokenResponse),
        );
      }
      if (url.endsWith('/api/auth/login')) {
        return Promise.resolve(
          jsonResponse({
            user: USER_B,
            accessToken: `token-for-${USER_B.id}`,
            tokenType: 'bearer',
            expiresIn: 900,
          } satisfies AuthTokenResponse),
        );
      }
      if (url.endsWith('/api/auth/logout')) {
        return Promise.resolve(jsonResponse({ loggedOut: true }));
      }
      return Promise.resolve(
        jsonResponse({ status: 'ok', message: 'healthy', timestamp: '2026-12-14T10:00:00Z' }),
      );
    });

    render(
      <QueryClientProvider client={appQueryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route
                path="/login"
                element={
                  <PublicOnlyRoute>
                    <LoginPage />
                  </PublicOnlyRoute>
                }
              />
              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <ProtectedHarness />
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('protected-content')).toHaveTextContent('Alice Engineer');
    });

    // Populate user-scoped caches & presets for User A
    appQueryClient.setQueryData(queryKeys.knowledgeBases.lists(), [{ id: 'kb-a', name: 'Secret A' }]);
    saveWorkflowSessionSnapshot(
      'run-a-1',
      {
        name: 'Flow A',
        entryNode: 'in_1',
        nodes: [{ id: 'in_1', type: 'input', config: {} }],
        edges: [],
      },
      { secret: 'alice-only' },
    );
    saveTeamPresetToStorage(
      {
        name: 'Alice Private Team',
        agents: [
          {
            id: 'a1',
            name: 'Helper',
            role: 'Analyst',
            instructions: 'Analyze carefully',
            allowedTools: [],
            maxSteps: 2,
          },
        ],
      },
      USER_A.id,
    );
    saveWorkflowPresetToStorage({
      userId: USER_A.id,
      definition: {
        name: 'Alice Flow',
        entryNode: 'in_1',
        nodes: [
          { id: 'in_1', type: 'input', config: {} },
          { id: 'out_1', type: 'output', config: { outputs: { v: '{{input.x}}' } } },
        ],
        edges: [{ source: 'in_1', target: 'out_1' }],
      },
    });

    expect(loadSavedTeamsFromStorage(USER_A.id)).toHaveLength(1);
    expect(loadSavedWorkflowsFromStorage(USER_A.id)).toHaveLength(1);
    expect(loadSavedTeamsFromStorage(USER_B.id)).toEqual([]);
    expect(loadSavedWorkflowsFromStorage(USER_B.id)).toEqual([]);

    // Sign out via header AccountMenu
    fireEvent.click(screen.getByRole('button', { name: /account menu for alice engineer/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /sign out/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to agentflow/i })).toBeInTheDocument();
    });

    expect(getAccessToken()).toBeNull();
    expect(appQueryClient.getQueryData(queryKeys.knowledgeBases.lists())).toBeUndefined();
    expect(getWorkflowSessionSnapshot('run-a-1')).toBeNull();

    // Sign in as User B -> User A cached data remains purged and presets isolated
    activeMockUser = USER_B;
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'bob@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'BobPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(screen.getByTestId('protected-content')).toHaveTextContent('Bob Builder');
    });
    expect(appQueryClient.getQueryData(queryKeys.knowledgeBases.lists())).toBeUndefined();
    expect(loadSavedTeamsFromStorage(USER_B.id)).toEqual([]);
    expect(loadSavedWorkflowsFromStorage(USER_B.id)).toEqual([]);
  });

  it('signs out cleanly and clears cached data when single-flight refresh fails on 401', async () => {
    document.cookie = 'agentflow_csrf=boot-csrf-fail; path=/';
    let refreshAttempt = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/refresh')) {
        refreshAttempt += 1;
        if (refreshAttempt === 1) {
          return Promise.resolve(
            jsonResponse({
              user: USER_A,
              accessToken: 'initial-token',
              tokenType: 'bearer',
              expiresIn: 900,
            } satisfies AuthTokenResponse),
          );
        }
        return Promise.resolve(
          jsonResponse(
            {
              error: 'Session expired due to token reuse detection.',
              code: 'REFRESH_TOKEN_REUSE_DETECTED',
            },
            401,
          ),
        );
      }
      if (url.endsWith('/api/knowledge-bases')) {
        return Promise.resolve(jsonResponse({ error: 'Expired', code: 'TOKEN_EXPIRED' }, 401));
      }
      return Promise.resolve(
        jsonResponse({ status: 'ok', message: 'healthy', timestamp: '2026-12-14T10:00:00Z' }),
      );
    });

    render(
      <QueryClientProvider client={appQueryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <ProtectedHarness />
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('protected-content')).toBeInTheDocument();
    });

    appQueryClient.setQueryData(queryKeys.knowledgeBases.lists(), [{ id: 'kb-stale' }]);

    await expect(apiClient.get('/api/knowledge-bases')).rejects.toMatchObject({
      status: 401,
      code: 'TOKEN_EXPIRED',
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to agentflow/i })).toBeInTheDocument();
    });
    expect(refreshAttempt).toBe(2);
    expect(getAccessToken()).toBeNull();
    expect(appQueryClient.getQueryData(queryKeys.knowledgeBases.lists())).toBeUndefined();
  });

  it('rejects late HTTP 200 responses after session logout/epoch change and skips refresh when no CSRF cookie exists', async () => {
    // 1. No agentflow_csrf cookie -> zero /api/auth/refresh boot calls
    const bootFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/refresh')) {
        throw new Error('Unexpected refresh request without CSRF cookie');
      }
      return Promise.resolve(
        jsonResponse({ status: 'ok', message: 'healthy', timestamp: '2026-12-14T10:00:00Z' }),
      );
    });

    render(
      <QueryClientProvider client={appQueryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <ProtectedHarness />
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to agentflow/i })).toBeInTheDocument();
    });
    expect(
      bootFetchSpy.mock.calls.some(([input]) => String(input).endsWith('/api/auth/refresh')),
    ).toBe(false);

    // 2. Late in-flight API response belonging to an earlier epoch is rejected with SESSION_CHANGED
    let resolveSlowFetch!: (res: Response) => void;
    bootFetchSpy.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveSlowFetch = resolve;
        }),
    );
    setAccessToken('alice-jwt');
    const pendingPromise = apiClient.get('/api/knowledge-bases');

    // Simulate logout bumping epoch before the slow response arrives
    const { incrementAuthEpoch } = await import('../../api');
    incrementAuthEpoch();
    setAccessToken(null);

    resolveSlowFetch(jsonResponse({ knowledgeBases: [{ id: 'secret-alice-kb' }] }));
    await expect(pendingPromise).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
      isAborted: true,
    });
  });
});
