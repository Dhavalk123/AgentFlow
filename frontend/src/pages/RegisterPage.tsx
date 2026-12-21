import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, KeyRound, ShieldCheck, UserPlus } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { authApi, isApiError } from '../api';
import { AuthLayout } from '../components/auth/AuthLayout';
import { sanitizeRedirectTarget } from '../components/auth/ProtectedRoute';
import { Button, Input } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import type { AuthRegistrationPolicyResponse } from '../types/api';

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
  const [inviteCode, setInviteCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [regPolicy, setRegPolicy] = useState<AuthRegistrationPolicyResponse>({
    mode: 'open',
    inviteCodeRequired: false,
  });

  useEffect(() => {
    const controller = new AbortController();
    authApi
      .registrationPolicy(controller.signal)
      .then((res) => {
        if (res && typeof res.mode === 'string') {
          setRegPolicy(res);
        }
      })
      .catch(() => {
        // Default safely in offline/unit contexts without blocking form interaction.
      });
    return () => controller.abort();
  }, []);

  const isRegistrationClosed = regPolicy.mode === 'closed';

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
    if (isRegistrationClosed) {
      setErrorMessage('Public account registration is currently disabled by administrator settings.');
      return;
    }
    if (regPolicy.inviteCodeRequired && !inviteCode.trim()) {
      setErrorMessage('An invitation code is required to register.');
      return;
    }

    setSubmitting(true);
    try {
      await register({
        name: trimmedName,
        email: trimmedEmail,
        password,
        ...(regPolicy.inviteCodeRequired ? { inviteCode: inviteCode.trim() } : {}),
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
      subtitle="Build, run, and understand AI-powered workflows in your personal workspace."
      footer={
        <div className="flex items-center justify-between gap-2">
          <span>Already have an account?</span>
          <Link
            to="/login"
            state={stateObj}
            className="font-medium text-[#635BDB] hover:text-[#5145CD] transition-colors"
          >
            Sign in
          </Link>
        </div>
      }
    >
      {isRegistrationClosed ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-[#FED7AA] bg-[#FFEDD5]/75 px-3.5 py-2.5 text-xs text-[#9A3412]"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#D97706]" aria-hidden="true" />
          <span>
            Public signup is disabled on this deployment (`REGISTRATION_MODE=closed`). Please
            sign in with an administrator-issued account.
          </span>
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
          <label htmlFor="register-name" className="block text-xs font-medium text-[#334155]">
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
          <label htmlFor="register-email" className="block text-xs font-medium text-[#334155]">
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
            <label htmlFor="register-password" className="block text-xs font-medium text-[#334155]">
              Password
            </label>
            <span className="text-[11px] text-[#64748B]">Min 8 characters</span>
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

        <div className="space-y-1.5">
          <label
            htmlFor="register-confirm-password"
            className="block text-xs font-medium text-[#334155]"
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

        {regPolicy.inviteCodeRequired ? (
          <div className="space-y-1.5">
            <label
              htmlFor="register-invite-code"
              className="flex items-center gap-1.5 text-xs font-medium text-[#334155]"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
              <span>Invitation code</span>
            </label>
            <Input
              id="register-invite-code"
              type="text"
              name="inviteCode"
              placeholder="Enter administrator invitation code"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              disabled={submitting || isRegistrationClosed}
              required
            />
          </div>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={submitting}
          disabled={isRegistrationClosed}
          leftIcon={<UserPlus className="h-4 w-4" aria-hidden="true" />}
          className="w-full"
        >
          {submitting ? 'Creating account…' : 'Create account'}
        </Button>

        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-[11px] text-[#475569] leading-relaxed space-y-1">
          <div className="flex items-center gap-1.5 font-semibold text-[#1E293B]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
            <span>Data &amp; AI Processing Notice</span>
          </div>
          <p>
            Submitted prompts, task text, and retrieved document chunks are sent to Google Gemini
            for AI processing. Extracted Knowledge Base chunks/vectors, saved definitions, and
            execution summaries are stored per account in PostgreSQL (raw uploaded files are not
            retained after processing). Avoid uploading sensitive or confidential files unless
            authorized.
          </p>
        </div>
      </form>
    </AuthLayout>
  );
}

export default RegisterPage;
