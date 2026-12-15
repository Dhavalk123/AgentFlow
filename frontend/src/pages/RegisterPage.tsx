import { useState } from 'react';
import type { FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, UserPlus } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { isApiError } from '../api';
import { AuthLayout } from '../components/auth/AuthLayout';
import { sanitizeRedirectTarget } from '../components/auth/ProtectedRoute';
import { Button, Input } from '../components/ui';
import { useAuth } from '../context/AuthContext';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const MAX_NAME_LENGTH = 120;

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const stateObj = location.state as { from?: unknown } | null;
  const redirectTarget = sanitizeRedirectTarget(stateObj?.from);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedName || trimmedName.length > MAX_NAME_LENGTH) {
      setErrorMessage(`Please enter a name between 1 and ${MAX_NAME_LENGTH} characters.`);
      return;
    }
    if (!trimmedEmail || !EMAIL_PATTERN.test(trimmedEmail)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
      setErrorMessage(`Password cannot exceed ${MAX_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (!password.trim()) {
      setErrorMessage('Password cannot consist solely of whitespace.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await register({
        name: trimmedName,
        email: trimmedEmail,
        password,
      });
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      if (isApiError(err)) {
        setErrorMessage(err.message);
      } else if (err instanceof Error && err.message) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Unable to create your account right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Set up your personal AgentFlow workspace in seconds."
      footer={
        <div className="flex items-center justify-between gap-2">
          <span>Already have an account?</span>
          <Link
            to="/login"
            state={stateObj}
            className="font-medium text-[#818cf8] hover:text-[#a5b4fc] transition-colors"
          >
            Sign in
          </Link>
        </div>
      }
    >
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
          <label htmlFor="register-name" className="block text-xs font-medium text-[#cbd5e1]">
            Full name
          </label>
          <Input
            id="register-name"
            type="text"
            name="name"
            autoComplete="name"
            placeholder="Alex Rivera"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={submitting}
            required
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="register-email" className="block text-xs font-medium text-[#cbd5e1]">
            Email address
          </label>
          <Input
            id="register-email"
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
          <div className="flex items-center justify-between">
            <label htmlFor="register-password" className="block text-xs font-medium text-[#cbd5e1]">
              Password
            </label>
            <span className="text-[11px] text-[#64748b]">Min 8 characters</span>
          </div>
          <div className="relative">
            <Input
              id="register-password"
              type={showPassword ? 'text' : 'password'}
              name="password"
              autoComplete="new-password"
              placeholder="Create a strong password"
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

        <div className="space-y-1.5">
          <label
            htmlFor="register-confirm-password"
            className="block text-xs font-medium text-[#cbd5e1]"
          >
            Confirm password
          </label>
          <Input
            id="register-confirm-password"
            type={showPassword ? 'text' : 'password'}
            name="confirmPassword"
            autoComplete="new-password"
            placeholder="Re-enter your password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={submitting}
            required
          />
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={submitting}
          leftIcon={<UserPlus className="h-4 w-4" aria-hidden="true" />}
          className="w-full"
        >
          {submitting ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
    </AuthLayout>
  );
}

export default RegisterPage;
