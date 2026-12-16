import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { cn } from '../../lib/cn';
import { describeFriendlyBackendError } from '../../lib/executionUtils';
import { Button, InfoHelp } from '../ui';

export interface FriendlyErrorCardProps {
  error: unknown;
  resourceLabel: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

export function FriendlyErrorCard({
  error,
  resourceLabel,
  onRetry,
  retryLabel = 'Try again',
  className,
}: FriendlyErrorCardProps) {
  const [showTechnical, setShowTechnical] = useState(false);
  const info = describeFriendlyBackendError(error, resourceLabel);

  return (
    <div
      role="alert"
      className={cn(
        'rounded-lg border border-[rgba(244,63,94,0.3)] bg-[rgba(244,63,94,0.07)] p-4',
        className,
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <AlertTriangle
            className="h-4 w-4 text-[#f43f5e] mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#ffe4e6]">
              <span>{info.title}</span>
              {info.helpTopicId ? <InfoHelp topicId={info.helpTopicId} /> : null}
            </h3>
            <p className="text-xs text-[#fecdd3]/90 leading-relaxed">
              {info.friendlyMessage}
            </p>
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

      <div className="mt-3 pt-2.5 border-t border-[rgba(244,63,94,0.18)]">
        <button
          type="button"
          onClick={() => setShowTechnical((prev) => !prev)}
          aria-expanded={showTechnical}
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#fda4af] hover:text-[#ffe4e6] cursor-pointer"
        >
          {showTechnical ? (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {showTechnical ? 'Hide technical error details' : 'Show technical error details'}
        </button>

        {showTechnical ? (
          <div className="mt-2 rounded-md border border-[rgba(244,63,94,0.24)] bg-[#0b1120] p-2.5 space-y-1 text-xs">
            {info.technicalCode ? (
              <div className="font-mono text-[11px] text-[#fda4af]">{info.technicalCode}</div>
            ) : null}
            <p className="font-mono text-[11px] text-[#cbd5e1] break-words">
              {info.technicalDetail}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
