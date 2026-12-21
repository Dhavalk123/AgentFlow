import { useState, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Clock,
  Info,
  Sparkles,
  Square,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { isApiError } from '../../api';
import { isUncertainExecutionError } from '../../lib/agentUtils';
import { formatDuration } from '../../lib/executionUtils';
import type { WorkbenchUtilityMeta } from '../../lib/workbenchUtils';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  JsonViewer,
  LoadingSpinner,
  StatusIndicator,
} from '../ui';

export interface WorkbenchUtilityShellProps {
  meta: WorkbenchUtilityMeta;
  onBackToOverview: () => void;
  transferNotice?: string | null;
  onDismissTransferNotice?: () => void;
  children: ReactNode;
}

export function WorkbenchUtilityShell({
  meta,
  onBackToOverview,
  transferNotice,
  onDismissTransferNotice,
  children,
}: WorkbenchUtilityShellProps) {
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onBackToOverview}
              leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
            >
              All Utilities
            </Button>
            <span className="text-[#CBD5E1]">/</span>
            <h2 className="text-base font-semibold text-[#1E293B]">{meta.title}</h2>
            <code className="rounded-md bg-[#F0F2F8] border border-[#E2E8F0] px-2 py-0.5 font-mono text-[11px] text-[#475569]">
              {meta.endpoint}
            </code>
          </div>
          <p className="text-xs text-[#64748B] leading-relaxed">{meta.description}</p>
        </div>

        <div className="shrink-0">
          {meta.trackedInHistory ? (
            <StatusIndicator
              status="completed"
              label="Saved to Activity History"
              showDot={false}
            />
          ) : (
            <StatusIndicator
              status="neutral"
              label="Instant Tool (Not Saved)"
              showDot={false}
            />
          )}
        </div>
      </div>

      {transferNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#C7D2FE] bg-[#EDE9FE]/70 px-4 py-2.5 text-xs text-[#312E81]"
        >
          <span>{transferNotice}</span>
          {onDismissTransferNotice ? (
            <button
              type="button"
              onClick={onDismissTransferNotice}
              className="underline text-[11px] shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}

      {children}
    </div>
  );
}

export function WorkbenchSplitWorkspace({
  input,
  output,
}: {
  input: ReactNode;
  output: ReactNode;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-12 items-start">
      <div className="lg:col-span-6 space-y-6 min-w-0">{input}</div>
      <div className="lg:col-span-6 space-y-6 min-w-0">{output}</div>
    </div>
  );
}

export function WorkbenchOutputPlaceholder({
  title,
  description,
  hints,
}: {
  title: string;
  description: string;
  hints?: string[];
}) {
  return (
    <Card className="border-dashed border-[#CBD5E1] bg-[#F8FAFC]/85">
      <CardContent className="p-6 text-center space-y-3">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl border border-[#DDD6FE] bg-[#EDE9FE] text-[#635BDB]">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="space-y-1 max-w-md mx-auto">
          <h3 className="text-sm font-semibold text-[#1E293B]">{title}</h3>
          <p className="text-xs text-[#64748B] leading-relaxed">{description}</p>
        </div>
        {hints && hints.length > 0 ? (
          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
            {hints.map((hint) => (
              <span
                key={hint}
                className="rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] text-[#475569]"
              >
                {hint}
              </span>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export interface WorkbenchMetricsGridProps {
  metrics: Array<{ label: string; value: string; hint?: string }>;
  durationMs?: number | null;
}

export function WorkbenchMetricsGrid({ metrics, durationMs }: WorkbenchMetricsGridProps) {
  const items = [
    ...(durationMs !== undefined && durationMs !== null
      ? [{ label: 'Time Taken', value: formatDuration(durationMs), hint: 'Client elapsed' }]
      : []),
    ...metrics,
  ];
  if (items.length === 0) return null;

  return (
    <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-3 text-xs">
      {items.map((item) => (
        <div
          key={item.label}
          className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2"
        >
          <div className="text-[#64748B] text-[11px]">{item.label}</div>
          <div className="mt-0.5 font-mono font-semibold text-[#1E293B] truncate" title={item.value}>
            {item.value}
          </div>
          {item.hint ? <div className="text-[10px] text-[#64748B] truncate">{item.hint}</div> : null}
        </div>
      ))}
    </div>
  );
}

export interface WorkbenchStatusFeedbackProps {
  isPending: boolean;
  pendingLabel: string;
  error: Error | null;
  resourceLabel: string;
  trackedInHistory?: boolean;
  stoppedByClient?: boolean;
  onStopWaiting?: () => void;
}

export function WorkbenchStatusFeedback({
  isPending,
  pendingLabel,
  error,
  resourceLabel,
  trackedInHistory = false,
  stoppedByClient = false,
  onStopWaiting,
}: WorkbenchStatusFeedbackProps) {
  return (
    <>
      {isPending ? (
        <div
          role="status"
          className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 text-xs"
        >
          <div className="flex items-start gap-3">
            <LoadingSpinner size="sm" label={pendingLabel} className="mt-0.5 shrink-0" />
            <div className="space-y-0.5">
              <div className="font-semibold text-[#1E3A8A]">{pendingLabel}</div>
              <p className="text-[#1D4ED8]/85">
                Synchronous backend request in progress — waiting for final result.
              </p>
            </div>
          </div>

          {onStopWaiting ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={onStopWaiting}
              leftIcon={<Square className="h-3 w-3" />}
            >
              Stop Waiting
            </Button>
          ) : null}
        </div>
      ) : null}

      {stoppedByClient ? (
        <div
          role="status"
          className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]"
        >
          Stopped waiting in your browser. Stopping the frontend request does not cancel
          already-started backend processing.
          {trackedInHistory ? (
            <>
              {' '}
              Inspect{' '}
              <Link to="/executions" className="underline font-medium text-[#B45309]">
                Activity History
              </Link>{' '}
              for the server outcome.
            </>
          ) : null}
        </div>
      ) : null}

      {error && !(isApiError(error) && error.isAborted) ? (
        isUncertainExecutionError(error) ? (
          <div
            role="alert"
            className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 flex items-start gap-2.5 text-xs"
          >
            <AlertTriangle className="h-4 w-4 text-[#D97706] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <div className="font-semibold text-[#92400E]">
                Connection interrupted — outcome uncertain
              </div>
              <p className="text-[#B45309] leading-relaxed">
                The browser lost connection or timed out waiting for the response. Avoid
                automatically resubmitting until you verify whether the request completed.
                {trackedInHistory ? (
                  <>
                    {' '}
                    Check{' '}
                    <Link to="/executions" className="underline font-medium text-[#92400E]">
                      Activity History
                    </Link>
                    .
                  </>
                ) : null}
              </p>
            </div>
          </div>
        ) : (
          <FriendlyErrorCard error={error} resourceLabel={resourceLabel} />
        )
      ) : null}
    </>
  );
}

export function WorkbenchExampleButton({
  label,
  onClick,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-medium text-[#334155] hover:border-[#635BDB] hover:bg-[#EEF2FF] hover:text-[#4338CA] transition-colors disabled:opacity-50 cursor-pointer"
    >
      <Sparkles className="h-3 w-3 text-[#635BDB]" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

export function WorkbenchRawPayloadToggle({
  data,
  title = 'Raw Backend Response JSON',
}: {
  data: unknown;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pt-1 space-y-2">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 text-xs font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{open ? 'Hide Technical Details & JSON' : 'Inspect Technical Details & JSON'}</span>
      </button>
      {open ? <JsonViewer data={data} title={title} /> : null}
    </div>
  );
}

export function WorkbenchResultCard({
  title,
  subtitle,
  trackedInHistory,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  trackedInHistory?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card variant="elevated">
      <CardHeader>
        <div className="min-w-0">
          <CardTitle className="flex flex-wrap items-center gap-2">
            <span>{title}</span>
            <StatusIndicator status="completed" label="Ready" showDot={false} />
          </CardTitle>
          {subtitle ? <CardDescription>{subtitle}</CardDescription> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
          {trackedInHistory ? (
            <Link
              to="/executions"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#5145CD] hover:text-[#4338CA]"
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Activity History</span>
            </Link>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B]">
              <Clock className="h-3 w-3" aria-hidden="true" />
              <span>Stateless run</span>
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

export function WorkbenchStatelessBanner({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11px] text-[#475569]">
      <Info className="h-3.5 w-3.5 text-[#635BDB] shrink-0 mt-0.5" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
