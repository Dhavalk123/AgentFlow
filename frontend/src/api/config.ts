/**
 * Centralized frontend API endpoint configuration.
 * Defaults to relative `/api` paths so Vite dev proxy (`vite.config.ts`) or same-origin
 * reverse proxies work without hardcoded hostnames.
 */
const rawBaseUrl = import.meta.env.VITE_API_BASE_URL;

export const API_BASE_URL: string =
  typeof rawBaseUrl === 'string' ? rawBaseUrl.trim().replace(/\/+$/, '') : '';

/**
 * Default timeout values (in milliseconds).
 * Long-running AI operations intentionally omit a short client-side timeout (`null`)
 * so server-side 60s–180s execution deadlines control termination safely.
 */
export const API_TIMEOUTS = {
  healthCheckMs: 5_000,
  standardMs: 30_000,
  longRunningMs: null as number | null,
} as const;
