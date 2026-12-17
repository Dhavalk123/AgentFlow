import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { BrandMark } from '../shared/BrandMark';
import { LoadingSpinner } from '../ui';

/**
 * Validates post-login redirect targets so open redirects to external origins or
 * protocol-relative URLs are always rejected safely.
 */
export function sanitizeRedirectTarget(candidate: unknown): string {
  if (typeof candidate !== 'string') {
    return '/';
  }
  const trimmed = candidate.trim();
  if (!trimmed || !trimmed.startsWith('/')) {
    return '/';
  }
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/';
  }
  if (trimmed.includes('://')) {
    return '/';
  }
  if (trimmed === '/login' || trimmed.startsWith('/login?') || trimmed === '/register' || trimmed.startsWith('/register?')) {
    return '/';
  }
  return trimmed;
}

export function AuthSessionRestoringScreen() {
  return (
    <div className="min-h-screen bg-[#F6F7FB] text-[#1E293B] flex flex-col items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 text-center space-y-4 shadow-[0_14px_32px_rgba(15,23,42,0.08)]">
        <div className="flex justify-center">
          <BrandMark />
        </div>
        <div className="flex justify-center pt-1">
          <LoadingSpinner size="md" label="Checking workspace session…" />
        </div>
        <p className="text-xs text-[#64748B]">
          Verifying your authenticated AgentFlow session.
        </p>
      </div>
    </div>
  );
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { status, isAuthenticated } = useAuth();
  const location = useLocation();

  if (status === 'restoring') {
    return <AuthSessionRestoringScreen />;
  }

  if (!isAuthenticated) {
    const requestedPath = `${location.pathname}${location.search}${location.hash}`;
    const safeTarget = sanitizeRedirectTarget(requestedPath);
    return <Navigate to="/login" replace state={{ from: safeTarget }} />;
  }

  return <>{children}</>;
}

export function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const { status, isAuthenticated } = useAuth();
  const location = useLocation();

  if (status === 'restoring') {
    return <AuthSessionRestoringScreen />;
  }

  if (isAuthenticated) {
    const stateObj = location.state as { from?: unknown } | null;
    const redirectTo = sanitizeRedirectTarget(stateObj?.from);
    return <Navigate to={redirectTo} replace />;
  }

  return <>{children}</>;
}
