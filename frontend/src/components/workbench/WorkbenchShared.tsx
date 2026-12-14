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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[rgba(148,163,184,0.16)] bg-[#0f172a] p-4">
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
            <span className="text-[#475569]">/</span>
            <h2 className="text-base font-semibold text-[#f8fafc]">{meta.title}</h2>
            <code className="rounded bg-[#0b1120] border border-[rgba(148,163,184,0.18)] px-2 py-0.5 font-mono text-[11px] text-[#94a3b8]">
              {meta.endpoint}
            </code>
          </div>
          <p className="text-xs text-[#94a3b8] leading-relaxed">{meta.description}</p>
        </div>

        <div className="shrink-0">
          {meta.trackedInHistory ? (
            <StatusIndicator
              status="completed"
              label="Tracked in Activity History"
              showDot={false}
            />
          ) : (
            <StatusIndicator
              status="neutral"
              label="Stateless (Not Persisted)"
              showDot={false}
            />
          )}
        </div>
      </div>

      {transferNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-[rgba(129,140,248,0.32)] bg-[rgba(129,140,248,0.08)] px-4 py-2.5 text-xs text-[#e0e7ff]"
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
    <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 text-xs">
      {items.map((item) => (
        <div
          key={item.label}
          className="rounded-md border border-[rgba(148,163,184,0.16)] bg-[#0b1120] px-3 py-2"
        >
          <div className="text-[#94a3b8] text-[11px]">{item.label}</div>
          <div className="mt-0.5 font-mono font-semibold text-[#f8fafc] truncate" title={item.value}>
            {item.value}
          </div>
          {item.hint ? <div className="text-[10px] text-[#64748b] truncate">{item.hint}</div> : null}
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
          className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-[rgba(56,189,248,0.3)] bg-[rgba(56,189,248,0.08)] p-4 text-xs"
        >
          <div className="flex items-start gap-3">
            <LoadingSpinner size="sm" label={pendingLabel} className="mt-0.5 shrink-0" />
            <div className="space-y-0.5">
              <div className="font-semibold text-[#e0f2fe]">{pendingLabel}</div>
              <p className="text-[#bae6fd]/85">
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
          className="rounded-lg border border-[rgba(245,158,11,0.32)] bg-[rgba(245,158,11,0.08)] px-4 py-3 text-xs text-[#fde68a]"
        >
          Stopped waiting in your browser. Stopping the frontend request does not cancel
          already-started backend processing.
          {trackedInHistory ? (
            <>
              {' '}
              Inspect{' '}
              <Link to="/executions" className="underline font-medium text-[#fef3c7]">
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
            className="rounded-lg border border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.08)] p-4 flex items-start gap-2.5 text-xs"
          >
            <AlertTriangle className="h-4 w-4 text-[#f59e0b] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <div className="font-semibold text-[#fef3c7]">
                Connection interrupted — outcome uncertain
              </div>
              <p className="text-[#fde68a]/90 leading-relaxed">
                The browser lost connection or timed out waiting for the response. Avoid
                automatically resubmitting until you verify whether the request completed.
                {trackedInHistory ? (
                  <>
                    {' '}
                    Check{' '}
                    <Link to="/executions" className="underline font-medium">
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
      className="inline-flex items-center gap-1 rounded border border-[rgba(148,163,184,0.22)] bg-[#0f172a] px-2.5 py-1 text-[11px] font-medium text-[#cbd5e1] hover:border-[#818cf8] hover:text-[#f8fafc] transition-colors disabled:opacity-50 cursor-pointer"
    >
      <Sparkles className="h-3 w-3 text-[#818cf8]" aria-hidden="true" />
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
        className="inline-flex items-center gap-1 text-xs font-medium text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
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
              className="inline-flex items-center gap-1 text-xs font-medium text-[#818cf8] hover:text-[#c7d2fe]"
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Activity History</span>
            </Link>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] text-[#64748b]">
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
    <div className="flex items-start gap-2 rounded-md border border-[rgba(148,163,184,0.18)] bg-[#0b1120] px-3 py-2 text-[11px] text-[#94a3b8]">
      <Info className="h-3.5 w-3.5 text-[#818cf8] shrink-0 mt-0.5" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
