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
      subtitle="Build, run, and understand AI-powered workflows across tools, documents, and agents."
      footer={
        <div className="flex items-center justify-between gap-2">
          <span>New to AgentFlow?</span>
          <Link
            to="/register"
            state={stateObj}
            className="font-medium text-[#635BDB] hover:text-[#5145CD] transition-colors"
          >
            Create an account
          </Link>
        </div>
      }
    >
      {sessionNotice ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-[#FED7AA] bg-[#FFEDD5]/70 px-3.5 py-2.5 text-xs text-[#9A3412]"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#D97706]" aria-hidden="true" />
          <span>{sessionNotice}</span>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#BE123C]"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#E11D48]" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <label htmlFor="login-email" className="block text-xs font-medium text-[#334155]">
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
          <label htmlFor="login-password" className="block text-xs font-medium text-[#334155]">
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
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 flex items-center px-2.5 text-[#64748B] hover:text-[#1E293B] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#635BDB] rounded-r-xl cursor-pointer"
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
