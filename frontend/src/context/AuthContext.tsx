import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import {
  authApi,
  CSRF_COOKIE_NAME,
  getAuthEpoch,
  incrementAuthEpoch,
  isApiError,
  readBrowserCookie,
  registerAuthClientHooks,
  setAccessToken,
} from '../api';
import { appQueryClient } from '../lib/queryClient';
import { setActiveStorageUserId } from '../lib/userStorageScope';
import { clearWorkflowSessionSnapshots } from '../lib/workflowSessionStore';
import {
  clearWorkflowDrafts,
  clearWorkflowDraftsExcept,
  clearWorkflowTransfers,
} from '../lib/workflowTransferStore';
import type {
  AuthLoginRequest,
  AuthRegisterRequest,
  AuthUser,
} from '../types/api';

export type AuthStatus = 'restoring' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  isAuthenticated: boolean;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  login: (payload: AuthLoginRequest) => Promise<AuthUser>;
  register: (payload: AuthRegisterRequest) => Promise<AuthUser>;
  logout: () => Promise<void>;
  clearSession: (notice?: string | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function purgeUserScopedClientState(nextUserId: string | null): void {
  setActiveStorageUserId(nextUserId);
  clearWorkflowSessionSnapshots();
  clearWorkflowTransfers();
  if (nextUserId) {
    clearWorkflowDraftsExcept(nextUserId);
  } else {
    clearWorkflowDrafts();
  }
  void appQueryClient.cancelQueries({
    predicate: (query) => query.queryKey[0] !== 'health',
  });
  appQueryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== 'health',
  });
  appQueryClient.getMutationCache().clear();
}

function mapSessionExpiryNotice(code?: string): string | null {
  if (!code) return null;
  if (code === 'ACCOUNT_DISABLED') {
    return 'Your account has been disabled. Please contact an administrator.';
  }
  if (code === 'REFRESH_TOKEN_REUSE_DETECTED') {
    return 'Your session ended due to security token verification. Please sign in again.';
  }
  if (code === 'REFRESH_TOKEN_EXPIRED' || code === 'TOKEN_EXPIRED') {
    return 'Your session expired. Please sign in again.';
  }
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('restoring');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const currentUserRef = useRef<AuthUser | null>(null);
  currentUserRef.current = user;

  const clearSession = useCallback((notice: string | null = null) => {
    incrementAuthEpoch();
    setAccessToken(null);
    purgeUserScopedClientState(null);
    setUser(null);
    setStatus('unauthenticated');
    setSessionNotice(notice);
  }, []);

  const establishAuthenticatedSession = useCallback(
    (nextUser: AuthUser, nextAccessToken: string, forceEpochBump = false) => {
      const previousId = currentUserRef.current?.id ?? null;
      const userChanged = previousId !== nextUser.id;
      if (forceEpochBump || (previousId !== null && userChanged)) {
        incrementAuthEpoch();
      }
      if (userChanged) {
        purgeUserScopedClientState(nextUser.id);
      } else {
        setActiveStorageUserId(nextUser.id);
      }
      setAccessToken(nextAccessToken);
      setUser(nextUser);
      setStatus('authenticated');
      setSessionNotice(null);
    },
    [],
  );

  const login = useCallback(
    async (payload: AuthLoginRequest): Promise<AuthUser> => {
      const result = await authApi.login(payload);
      establishAuthenticatedSession(result.user, result.accessToken, true);
      return result.user;
    },
    [establishAuthenticatedSession],
  );

  const register = useCallback(
    async (payload: AuthRegisterRequest): Promise<AuthUser> => {
      const result = await authApi.register(payload);
      establishAuthenticatedSession(result.user, result.accessToken, true);
      return result.user;
    },
    [establishAuthenticatedSession],
  );

  const logout = useCallback(async (): Promise<void> => {
    clearSession(null);
    try {
      await authApi.logout();
    } catch {
      // Server session revocation best-effort when network is unavailable.
    }
  }, [clearSession]);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  // Coordinate 401 refresh retries and automatic sign-out on definitive auth expiration.
  useEffect(() => {
    registerAuthClientHooks({
      refreshToken: async () => {
        const epochAtStart = getAuthEpoch();
        try {
          const refreshed = await authApi.refreshSingleFlight();
          if (getAuthEpoch() !== epochAtStart) {
            return null;
          }
          establishAuthenticatedSession(refreshed.user, refreshed.accessToken);
          return refreshed.accessToken;
        } catch (err) {
          if (getAuthEpoch() !== epochAtStart) {
            return null;
          }
          if (isApiError(err) && (err.status === 401 || err.status === 403)) {
            clearSession(mapSessionExpiryNotice(err.code));
          }
          return null;
        }
      },
      onUnauthorized: (code?: string) => {
        clearSession(mapSessionExpiryNotice(code));
      },
    });

    return () => {
      registerAuthClientHooks(null);
    };
  }, [clearSession, establishAuthenticatedSession]);

  // Attempt silent session restoration once on startup when a CSRF session cookie exists.
  useEffect(() => {
    if (!readBrowserCookie(CSRF_COOKIE_NAME)) {
      setAccessToken(null);
      setActiveStorageUserId(null);
      setUser(null);
      setStatus('unauthenticated');
      return;
    }

    let cancelled = false;
    const epochAtBoot = getAuthEpoch();

    void (async () => {
      try {
        const restored = await authApi.refreshSingleFlight();
        if (cancelled || getAuthEpoch() !== epochAtBoot) {
          return;
        }
        establishAuthenticatedSession(restored.user, restored.accessToken);
      } catch {
        if (cancelled || getAuthEpoch() !== epochAtBoot) {
          return;
        }
        setAccessToken(null);
        setActiveStorageUserId(null);
        setUser(null);
        setStatus('unauthenticated');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [establishAuthenticatedSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      isAuthenticated: status === 'authenticated' && user !== null,
      sessionNotice,
      clearSessionNotice,
      login,
      register,
      logout,
      clearSession,
    }),
    [
      status,
      user,
      sessionNotice,
      clearSessionNotice,
      login,
      register,
      logout,
      clearSession,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}
