import type {
  AuthLoginRequest,
  AuthLogoutResponse,
  AuthRegisterRequest,
  AuthRegistrationPolicyResponse,
  AuthTokenResponse,
  AuthUser,
} from '../../types/api';
import { apiClient, readBrowserCookie } from '../client';

export const CSRF_COOKIE_NAME = 'agentflow_csrf';
export const CSRF_HEADER_NAME = 'X-CSRF-Token';

function buildCsrfHeaders(): Record<string, string> {
  const csrf = readBrowserCookie(CSRF_COOKIE_NAME);
  return csrf ? { [CSRF_HEADER_NAME]: csrf } : {};
}

let inFlightRefresh: Promise<AuthTokenResponse> | null = null;

export const authApi = {
  registrationPolicy: (signal?: AbortSignal) =>
    apiClient.get<AuthRegistrationPolicyResponse>('/api/auth/registration-policy', {
      signal,
      skipAuth: true,
    }),

  register: (payload: AuthRegisterRequest, signal?: AbortSignal) =>
    apiClient.post<AuthTokenResponse>('/api/auth/register', payload, {
      signal,
      skipAuth: true,
    }),

  login: (payload: AuthLoginRequest, signal?: AbortSignal) =>
    apiClient.post<AuthTokenResponse>('/api/auth/login', payload, {
      signal,
      skipAuth: true,
    }),

  refresh: (signal?: AbortSignal) =>
    apiClient.post<AuthTokenResponse>('/api/auth/refresh', undefined, {
      signal,
      skipAuth: true,
      headers: buildCsrfHeaders(),
    }),

  refreshSingleFlight: (): Promise<AuthTokenResponse> => {
    if (inFlightRefresh) {
      return inFlightRefresh;
    }
    inFlightRefresh = authApi.refresh().finally(() => {
      inFlightRefresh = null;
    });
    return inFlightRefresh;
  },

  logout: (signal?: AbortSignal) =>
    apiClient.post<AuthLogoutResponse>('/api/auth/logout', undefined, {
      signal,
      skipAuth: true,
      headers: buildCsrfHeaders(),
    }),

  me: (signal?: AbortSignal) =>
    apiClient.get<AuthUser>('/api/auth/me', {
      signal,
    }),
};

export function resetInFlightRefreshForTest(): void {
  inFlightRefresh = null;
}
