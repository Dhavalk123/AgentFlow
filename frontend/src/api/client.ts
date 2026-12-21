import { API_BASE_URL, API_TIMEOUTS } from './config';

export type QueryParamValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryParamValue>;

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  query?: QueryParams;
  body?: unknown;
  formData?: FormData;
  signal?: AbortSignal;
  /**
   * Explicit timeout in ms. Pass `null` to disable client-side abort timeout
   * (recommended for long-running AI, agent, or synchronous workflow endpoints).
   */
  timeoutMs?: number | null;
  headers?: Record<string, string>;
  skipAuth?: boolean;
  includeCredentials?: boolean;
  _retriedAfterRefresh?: boolean;
}

export interface AuthClientHooks {
  refreshToken: () => Promise<string | null>;
  onUnauthorized: (code?: string) => void;
}

let inMemoryAccessToken: string | null = null;
let currentAuthEpoch = 0;
let authClientHooks: AuthClientHooks | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAuthEpoch(): number {
  return currentAuthEpoch;
}

export function incrementAuthEpoch(): number {
  currentAuthEpoch += 1;
  return currentAuthEpoch;
}

export function registerAuthClientHooks(hooks: AuthClientHooks | null): void {
  authClientHooks = hooks;
}

export function readBrowserCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) {
    return null;
  }
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const raw = trimmed.slice(prefix.length);
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

function isAuthLifecyclePath(path: string): boolean {
  const normalized = path.split('?')[0] ?? path;
  return (
    normalized === '/api/auth/login' ||
    normalized === '/api/auth/register' ||
    normalized === '/api/auth/refresh' ||
    normalized === '/api/auth/logout'
  );
}

export interface ApiErrorOptions {
  message: string;
  status: number;
  code: string;
  partialExecution?: Record<string, unknown> | null;
  isNetworkError?: boolean;
  isTimeout?: boolean;
  isAborted?: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly partialExecution: Record<string, unknown> | null;
  readonly isNetworkError: boolean;
  readonly isTimeout: boolean;
  readonly isAborted: boolean;

  constructor(options: ApiErrorOptions) {
    super(options.message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.partialExecution = options.partialExecution ?? null;
    this.isNetworkError = Boolean(options.isNetworkError);
    this.isTimeout = Boolean(options.isTimeout);
    this.isAborted = Boolean(options.isAborted);
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function buildApiUrl(path: string, query?: QueryParams): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;

  if (!query) {
    return base;
  }

  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    searchParams.set(key, String(value));
  }

  const qs = searchParams.toString();
  return qs ? `${base}?${qs}` : base;
}

interface SignalMergeResult {
  signal?: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
}

function createRequestSignal(
  externalSignal?: AbortSignal,
  timeoutMs?: number | null,
): SignalMergeResult {
  let timedOut = false;
  let timerId: number | undefined;
  let timeoutController: AbortController | undefined;
  let combinedController: AbortController | undefined;

  const cleanupListeners: Array<() => void> = [];

  if (typeof timeoutMs === 'number' && timeoutMs > 0) {
    timeoutController = new AbortController();
    timerId = window.setTimeout(() => {
      timedOut = true;
      timeoutController?.abort();
    }, timeoutMs);
  }

  let effectiveSignal: AbortSignal | undefined;

  if (externalSignal && timeoutController) {
    combinedController = new AbortController();
    const forwardAbort = () => combinedController?.abort();

    if (externalSignal.aborted || timeoutController.signal.aborted) {
      combinedController.abort();
    } else {
      externalSignal.addEventListener('abort', forwardAbort, { once: true });
      timeoutController.signal.addEventListener('abort', forwardAbort, { once: true });
      cleanupListeners.push(() => {
        externalSignal.removeEventListener('abort', forwardAbort);
        timeoutController?.signal.removeEventListener('abort', forwardAbort);
      });
    }
    effectiveSignal = combinedController.signal;
  } else {
    effectiveSignal = externalSignal ?? timeoutController?.signal;
  }

  return {
    signal: effectiveSignal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
      for (const remove of cleanupListeners) {
        remove();
      }
    },
  };
}

function isStructuredBackendError(
  value: unknown,
): value is { error: string; code: string; execution?: Record<string, unknown> | null } {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.error === 'string' && typeof record.code === 'string';
}

function extractFastApiDetail(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const detail = (value as Record<string, unknown>).detail;
  if (typeof detail === 'string') {
    return detail;
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0];
    if (typeof first === 'object' && first !== null && typeof (first as Record<string, unknown>).msg === 'string') {
      return String((first as Record<string, unknown>).msg);
    }
  }
  return null;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const {
    method = 'GET',
    query,
    body,
    formData,
    signal,
    timeoutMs = API_TIMEOUTS.standardMs,
    headers = {},
    skipAuth = false,
    includeCredentials = true,
    _retriedAfterRefresh = false,
  } = options;

  const url = buildApiUrl(path, query);
  const requestHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...headers,
  };

  if (!skipAuth && inMemoryAccessToken && !requestHeaders.Authorization && !requestHeaders.authorization) {
    requestHeaders.Authorization = `Bearer ${inMemoryAccessToken}`;
  }

  let fetchBody: BodyInit | undefined;
  if (formData !== undefined) {
    // Allow browser to compute multipart boundary automatically.
    fetchBody = formData;
  } else if (body !== undefined) {
    requestHeaders['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }

  const signalHandle = createRequestSignal(signal, timeoutMs);
  const requestAuthEpoch = currentAuthEpoch;

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: fetchBody,
      signal: signalHandle.signal,
      credentials: includeCredentials ? 'include' : 'same-origin',
    });
  } catch (err) {
    signalHandle.cleanup();

    if (signalHandle.didTimeout()) {
      throw new ApiError({
        message: 'Request timed out waiting for the backend server.',
        status: 0,
        code: 'REQUEST_TIMEOUT',
        isTimeout: true,
      });
    }

    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError({
        message: 'Request was cancelled.',
        status: 0,
        code: 'REQUEST_ABORTED',
        isAborted: true,
      });
    }

    throw new ApiError({
      message: 'Unable to reach the AgentFlow backend server.',
      status: 0,
      code: 'NETWORK_ERROR',
      isNetworkError: true,
    });
  }

  signalHandle.cleanup();

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.toLowerCase().includes('application/json');

  let parsedBody: unknown = null;
  if (isJson) {
    try {
      parsedBody = await response.json();
    } catch {
      throw new ApiError({
        message: 'Backend returned malformed JSON.',
        status: response.status,
        code: 'INVALID_RESPONSE',
      });
    }
  } else {
    const rawText = await response.text();
    if (!response.ok) {
      // Vite proxy returns non-JSON 500/502/504 when the upstream Python server is stopped.
      const trimmed = rawText.trim();
      const isProxyStatus =
        response.status === 502 || response.status === 503 || response.status === 504 || response.status === 500;
      const looksLikeProxyFailure =
        !trimmed ||
        trimmed.toLowerCase().includes('econnrefused') ||
        trimmed.toLowerCase().includes('trying to proxy');
      if (isProxyStatus && looksLikeProxyFailure) {
        throw new ApiError({
          message: 'Backend server is unreachable via API proxy.',
          status: response.status,
          code: 'PROXY_UNREACHABLE',
          isNetworkError: true,
        });
      }
      throw new ApiError({
        message: trimmed || `Request failed with HTTP ${response.status}.`,
        status: response.status,
        code: `HTTP_${response.status}`,
      });
    }
  }

  if (!response.ok) {
    const apiErr = isStructuredBackendError(parsedBody)
      ? new ApiError({
          message: parsedBody.error,
          status: response.status,
          code: parsedBody.code,
          partialExecution: parsedBody.execution ?? null,
        })
      : new ApiError({
          message: extractFastApiDetail(parsedBody) ?? `Request failed with HTTP ${response.status}.`,
          status: response.status,
          code: `HTTP_${response.status}`,
        });

    const isLifecycleRoute = isAuthLifecyclePath(path);
    if (
      response.status === 401 &&
      !skipAuth &&
      !_retriedAfterRefresh &&
      !isLifecycleRoute &&
      authClientHooks
    ) {
      const epochAtFailure = currentAuthEpoch;
      const refreshedToken = await authClientHooks.refreshToken();
      if (refreshedToken && currentAuthEpoch === epochAtFailure && !signal?.aborted) {
        return apiRequest<T>(path, {
          ...options,
          _retriedAfterRefresh: true,
        });
      }
      if (currentAuthEpoch === epochAtFailure) {
        authClientHooks.onUnauthorized(apiErr.code);
      }
    } else if (
      response.status === 403 &&
      apiErr.code === 'ACCOUNT_DISABLED' &&
      !isLifecycleRoute
    ) {
      authClientHooks?.onUnauthorized(apiErr.code);
    }

    throw apiErr;
  }

  if (!isJson) {
    throw new ApiError({
      message: 'Expected a JSON response from the backend server.',
      status: response.status,
      code: 'INVALID_RESPONSE',
    });
  }

  if (!skipAuth && requestAuthEpoch !== currentAuthEpoch) {
    throw new ApiError({
      message: 'Session changed before request completed.',
      status: 0,
      code: 'SESSION_CHANGED',
      isAborted: true,
    });
  }

  return parsedBody as T;
}

export const apiClient = {
  get: <T>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'body' | 'formData'>) =>
    apiRequest<T>(path, { ...options, method: 'GET' }),

  post: <T>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body' | 'formData'>,
  ) => apiRequest<T>(path, { ...options, method: 'POST', body }),

  put: <T>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body' | 'formData'>,
  ) => apiRequest<T>(path, { ...options, method: 'PUT', body }),

  postForm: <T>(
    path: string,
    formData: FormData,
    options?: Omit<ApiRequestOptions, 'method' | 'body' | 'formData'>,
  ) => apiRequest<T>(path, { ...options, method: 'POST', formData }),

  delete: <T>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'body' | 'formData'>) =>
    apiRequest<T>(path, { ...options, method: 'DELETE' }),
};
