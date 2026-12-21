import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Server } from 'lucide-react';
import { useBackendHealth } from '../../hooks/useBackendHealth';
import { cn } from '../../lib/cn';
import { Button, StatusIndicator, Tooltip } from '../ui';
import type { StatusTone } from '../ui';

const HEALTH_LABEL_MAP: Record<
  ReturnType<typeof useBackendHealth>['connectionState'],
  { label: string; tone: StatusTone }
> = {
  checking: { label: 'Checking API', tone: 'checking' },
  connected: { label: 'API Connected', tone: 'connected' },
  disconnected: { label: 'API Disconnected', tone: 'disconnected' },
  unexpected_error: { label: 'API Error', tone: 'unexpected_error' },
};

export function BackendHealthBadge() {
  const {
    connectionState,
    data,
    latencyMs,
    errorMessage,
    errorCode,
    isFetching,
    refetch,
  } = useBackendHealth();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const badgeConfig = HEALTH_LABEL_MAP[connectionState];
  const isConnected = connectionState === 'connected';
  const triggerTooltip =
    isConnected && latencyMs !== null
      ? `${badgeConfig.label} (${latencyMs} ms)`
      : badgeConfig.label;

  return (
    <div ref={containerRef} className="relative">
      <Tooltip content={triggerTooltip}>
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={triggerTooltip}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 text-xs shadow-[0_1px_2px_rgba(15,23,42,0.03)] motion-safe:transition-colors hover:border-[#CBD5E1] cursor-pointer',
          )}
        >
          {isConnected ? (
            <>
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 rounded-full bg-[#059669]"
              />
              <span className="sr-only">{triggerTooltip}</span>
            </>
          ) : (
            <StatusIndicator
              status={badgeConfig.tone}
              label={badgeConfig.label}
              variant="inline"
            />
          )}
        </button>
      </Tooltip>

      {open ? (
        <div
          role="dialog"
          aria-label="Backend health details"
          className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-[0_18px_40px_-12px_rgba(15,23,42,0.18)] z-50 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#1E293B]">
              <Server className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
              <span>Backend Connection</span>
            </div>
            <StatusIndicator status={badgeConfig.tone} label={badgeConfig.label} />
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#64748B]">Endpoint</span>
              <code className="font-mono text-[11px] text-[#334155]">GET /api/health</code>
            </div>
            {connectionState === 'connected' && data ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[#64748B]">Response</span>
                  <span className="text-[#1E293B] font-medium">{data.message}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#64748B]">Latency</span>
                  <span className="font-mono text-[#334155]">{latencyMs} ms</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#64748B]">Timestamp</span>
                  <span className="font-mono text-[11px] text-[#64748B]">
                    {data.timestamp}
                  </span>
                </div>
              </>
            ) : null}

            {errorMessage ? (
              <div className="pt-1 space-y-1">
                {errorCode ? (
                  <div className="font-mono text-[11px] text-[#BE123C]">{errorCode}</div>
                ) : null}
                <p className="text-[#9F1239] leading-relaxed">{errorMessage}</p>
              </div>
            ) : null}
          </div>

          <p className="text-[11px] text-[#64748B] leading-relaxed">
            This check verifies FastAPI HTTP reachability only. PostgreSQL and Gemini
            availability are validated independently during operations.
          </p>

          <div className="flex justify-end">
            <Button
              variant="secondary"
              size="sm"
              loading={isFetching}
              onClick={refetch}
              leftIcon={<RefreshCw className="h-3 w-3" />}
            >
              Re-check health
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
