import { getActiveStorageUserId } from './userStorageScope';

const FTUE_DISMISSED_PREFIX = 'agentflow.ftueDismissed.v1.';

function getFtueKey(userId?: string | null): string | null {
  const scope = userId ?? getActiveStorageUserId();
  if (!scope || !scope.trim()) {
    return null;
  }
  return `${FTUE_DISMISSED_PREFIX}${scope.trim()}`;
}

export function isOnboardingDismissed(userId?: string | null): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  const key = getFtueKey(userId);
  if (!key) return false;
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function setOnboardingDismissed(
  dismissed: boolean,
  userId?: string | null,
): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  const key = getFtueKey(userId);
  if (!key) return;
  try {
    if (dismissed) {
      window.localStorage.setItem(key, '1');
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore private-browsing/storage quota errors
  }
}
