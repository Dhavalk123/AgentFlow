import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Button } from './Button';
import { JsonViewer } from './JsonViewer';

export interface ErrorStateProps {
  title?: string;
  message: string;
  code?: string | null;
  onRetry?: () => void;
  retryLabel?: string;
  partialExecution?: Record<string, unknown> | null;
  className?: string;
}

export function ErrorState({
  title = 'Request Error',
  message,
  code,
  onRetry,
  retryLabel = 'Retry',
  partialExecution,
  className,
}: ErrorStateProps) {
  const [showTrace, setShowTrace] = useState(false);

  return (
    <div
      role="alert"
      className={cn(
        'rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4',
        className,
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <AlertTriangle
            className="h-4 w-4 text-[#E11D48] mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-[#881337]">{title}</h3>
              {code ? (
                <span className="rounded border border-[#FECDD3] bg-[#FFE4E6] px-1.5 py-0.5 font-mono text-[11px] text-[#BE123C]">
                  {code}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-[#9F1239] leading-relaxed">{message}</p>
          </div>
        </div>

        {onRetry ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={onRetry}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            className="shrink-0"
          >
            {retryLabel}
          </Button>
        ) : null}
      </div>

      {partialExecution ? (
        <div className="mt-3 pt-3 border-t border-[#FECDD3]">
          <button
            type="button"
            onClick={() => setShowTrace((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#BE123C] hover:text-[#881337] cursor-pointer"
          >
            {showTrace ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {showTrace ? 'Hide partial execution payload' : 'Inspect partial execution payload'}
          </button>
          {showTrace ? (
            <div className="mt-2.5">
              <JsonViewer data={partialExecution} title="Partial Execution Trace" />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
