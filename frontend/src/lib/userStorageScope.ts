let activeStorageUserId: string | null = null;

/** Sets the authenticated user ID used to namespace browser-local presets. */
export function setActiveStorageUserId(userId: string | null): void {
  const trimmed = typeof userId === 'string' ? userId.trim() : '';
  activeStorageUserId = trimmed || null;
}

export function getActiveStorageUserId(): string | null {
  return activeStorageUserId;
}

/**
 * Resolves a user-namespaced localStorage key.
 * Note: device-local storage is convenience-only and never trusted for security.
 */
export function resolveUserScopedStorageKey(
  baseKey: string,
  explicitUserId?: string | null,
): string {
  const rawId = explicitUserId !== undefined ? explicitUserId : activeStorageUserId;
  const trimmed = typeof rawId === 'string' ? rawId.trim() : '';
  return trimmed ? `${baseKey}:${trimmed}` : baseKey;
}
