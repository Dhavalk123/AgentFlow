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
  success: 'bg-[#D1FAE5] text-[#065F46] border-[#A7F3D0]',
  info: 'bg-[#DBEAFE] text-[#1E40AF] border-[#BFDBFE]',
  accent: 'bg-[#EDE9FE] text-[#5145CD] border-[#DDD6FE]',
  error: 'bg-[#FFE4E6] text-[#BE123C] border-[#FECDD3]',
  warning: 'bg-[#FFEDD5] text-[#9A3412] border-[#FED7AA]',
  neutral: 'bg-[#F0F2F8] text-[#475569] border-[#E2E8F0]',
};

const CATEGORY_DOT_CLASSES: Record<VisualCategory, string> = {
  success: 'bg-[#059669]',
  info: 'bg-[#0284C7]',
  accent: 'bg-[#635BDB]',
  error: 'bg-[#E11D48]',
  warning: 'bg-[#D97706]',
  neutral: 'bg-[#64748B]',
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
            'absolute inline-flex h-full w-full rounded-full opacity-75 motion-safe:animate-ping',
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
      <span className={cn('inline-flex items-center gap-2 text-xs font-medium text-[#334155]', className)}>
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
