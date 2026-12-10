import { cn } from '../../lib/cn';

export type StatusTone =
  | 'completed'
  | 'connected'
  | 'success'
  | 'running'
  | 'checking'
  | 'info'
  | 'queued'
  | 'accent'
  | 'failed'
  | 'disconnected'
  | 'error'
  | 'timed_out'
  | 'budget_exhausted'
  | 'unexpected_error'
  | 'warning'
  | 'cancelled'
  | 'neutral';

export interface StatusIndicatorProps {
  status: StatusTone;
  label?: string;
  showDot?: boolean;
  pulse?: boolean;
  variant?: 'badge' | 'inline';
  className?: string;
}

type VisualCategory = 'success' | 'info' | 'accent' | 'error' | 'warning' | 'neutral';

const STATUS_CATEGORY_MAP: Record<StatusTone, VisualCategory> = {
  completed: 'success',
  connected: 'success',
  success: 'success',
  running: 'info',
  checking: 'info',
  info: 'info',
  queued: 'accent',
  accent: 'accent',
  failed: 'error',
  disconnected: 'error',
  error: 'error',
  timed_out: 'warning',
  budget_exhausted: 'warning',
  unexpected_error: 'warning',
  warning: 'warning',
  cancelled: 'neutral',
  neutral: 'neutral',
};

const CATEGORY_BADGE_CLASSES: Record<VisualCategory, string> = {
  success:
    'bg-[rgba(16,185,129,0.12)] text-[#6ee7b7] border-[rgba(16,185,129,0.28)]',
  info: 'bg-[rgba(56,189,248,0.12)] text-[#7dd3fc] border-[rgba(56,189,248,0.28)]',
  accent:
    'bg-[rgba(129,140,248,0.14)] text-[#c7d2fe] border-[rgba(129,140,248,0.34)]',
  error: 'bg-[rgba(244,63,94,0.12)] text-[#fda4af] border-[rgba(244,63,94,0.3)]',
  warning:
    'bg-[rgba(245,158,11,0.12)] text-[#fcd34d] border-[rgba(245,158,11,0.28)]',
  neutral:
    'bg-[rgba(148,163,184,0.1)] text-[#cbd5e1] border-[rgba(148,163,184,0.22)]',
};

const CATEGORY_DOT_CLASSES: Record<VisualCategory, string> = {
  success: 'bg-[#10b981]',
  info: 'bg-[#38bdf8]',
  accent: 'bg-[#818cf8]',
  error: 'bg-[#f43f5e]',
  warning: 'bg-[#f59e0b]',
  neutral: 'bg-[#94a3b8]',
};

function formatStatusLabel(status: StatusTone): string {
  return status.replace(/_/g, ' ');
}

export function StatusIndicator({
  status,
  label,
  showDot = true,
  pulse,
  variant = 'badge',
  className,
}: StatusIndicatorProps) {
  const category = STATUS_CATEGORY_MAP[status];
  const shouldPulse = pulse ?? (status === 'running' || status === 'checking');
  const displayLabel = label ?? formatStatusLabel(status);

  const dot = showDot ? (
    <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
      {shouldPulse ? (
        <span
          className={cn(
            'absolute inline-flex h-full w-full rounded-full opacity-75 animate-ping',
            CATEGORY_DOT_CLASSES[category],
          )}
        />
      ) : null}
      <span
        className={cn(
          'relative inline-flex rounded-full h-2 w-2',
          CATEGORY_DOT_CLASSES[category],
        )}
      />
    </span>
  ) : null;

  if (variant === 'inline') {
    return (
      <span className={cn('inline-flex items-center gap-2 text-xs font-medium text-[#cbd5e1]', className)}>
        {dot}
        <span className="capitalize">{displayLabel}</span>
      </span>
    );
  }

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize',
        CATEGORY_BADGE_CLASSES[category],
        className,
      )}
    >
      {dot}
      <span>{displayLabel}</span>
    </span>
  );
}
