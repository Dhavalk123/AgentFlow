import { useState } from 'react';
import type { FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, LogIn } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { isApiError } from '../api';
import { AuthLayout } from '../components/auth/AuthLayout';
import { sanitizeRedirectTarget } from '../components/auth/ProtectedRoute';
import { Button, Input } from '../components/ui';
import { useAuth } from '../context/AuthContext';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginPage() {
  const { login, sessionNotice, clearSessionNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const stateObj = location.state as { from?: unknown } | null;
  const redirectTarget = sanitizeRedirectTarget(stateObj?.from);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    clearSessionNotice();

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !EMAIL_PATTERN.test(trimmedEmail)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setErrorMessage('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      await login({ email: trimmedEmail, password });
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      if (isApiError(err)) {
        setErrorMessage(err.message);
      } else if (err instanceof Error && err.message) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Unable to sign in right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Sign in to AgentFlow"
      subtitle="Access your workflows, knowledge bases, AI agents, and execution logs."
      footer={
        <div className="flex items-center justify-between gap-2">
          <span>New to AgentFlow?</span>
          <Link
            to="/register"
            state={stateObj}
            className="font-medium text-[#818cf8] hover:text-[#a5b4fc] transition-colors"
          >
            Create an account
          </Link>
        </div>
      }
    >
      {sessionNotice ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-[rgba(245,158,11,0.3)] bg-[rgba(245,158,11,0.08)] px-3.5 py-2.5 text-xs text-[#fcd34d]"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#f59e0b]" aria-hidden="true" />
          <span>{sessionNotice}</span>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-[rgba(244,63,94,0.35)] bg-[rgba(244,63,94,0.09)] px-3.5 py-2.5 text-xs text-[#fda4af]"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#f43f5e]" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <label htmlFor="login-email" className="block text-xs font-medium text-[#cbd5e1]">
            Email address
          </label>
          <Input
            id="login-email"
            type="email"
            name="email"
            autoComplete="email"
            placeholder="engineer@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={submitting}
            required
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="login-password" className="block text-xs font-medium text-[#cbd5e1]">
            Password
          </label>
          <div className="relative">
            <Input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              name="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              className="pr-10"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute inset-y-0 right-0 flex items-center px-2.5 text-[#94a3b8] hover:text-[#e2e8f0] cursor-pointer"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={submitting}
          leftIcon={<LogIn className="h-4 w-4" aria-hidden="true" />}
          className="w-full"
        >
          {submitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </AuthLayout>
  );
}

export default LoginPage;
