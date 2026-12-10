import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Server } from 'lucide-react';
import { useBackendHealth } from '../../hooks/useBackendHealth';
import { cn } from '../../lib/cn';
import { Button, StatusIndicator } from '../ui';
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

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Backend connection status: ${badgeConfig.label}`}
        className={cn(
          'inline-flex items-center gap-2 rounded-full border border-[rgba(148,163,184,0.2)] bg-[#131c31] px-2.5 py-1 text-xs transition-colors hover:border-[rgba(148,163,184,0.36)] cursor-pointer',
        )}
      >
        <StatusIndicator
          status={badgeConfig.tone}
          label={badgeConfig.label}
          variant="inline"
        />
        {connectionState === 'connected' && latencyMs !== null ? (
          <span className="hidden sm:inline font-mono text-[11px] text-[#64748b]">
            {latencyMs}ms
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Backend health details"
          className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-[rgba(148,163,184,0.24)] bg-[#0f172a] p-4 shadow-2xl z-50 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#f1f5f9]">
              <Server className="h-3.5 w-3.5 text-[#818cf8]" aria-hidden="true" />
              <span>Backend Connection</span>
            </div>
            <StatusIndicator status={badgeConfig.tone} label={badgeConfig.label} />
          </div>

          <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0b1120] p-2.5 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#94a3b8]">Endpoint</span>
              <code className="font-mono text-[11px] text-[#cbd5e1]">GET /api/health</code>
            </div>
            {connectionState === 'connected' && data ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[#94a3b8]">Response</span>
                  <span className="text-[#e2e8f0]">{data.message}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#94a3b8]">Latency</span>
                  <span className="font-mono text-[#cbd5e1]">{latencyMs} ms</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#94a3b8]">Timestamp</span>
                  <span className="font-mono text-[11px] text-[#94a3b8]">
                    {data.timestamp}
                  </span>
                </div>
              </>
            ) : null}

            {errorMessage ? (
              <div className="pt-1 space-y-1">
                {errorCode ? (
                  <div className="font-mono text-[11px] text-[#fda4af]">{errorCode}</div>
                ) : null}
                <p className="text-[#fecdd3]/90 leading-relaxed">{errorMessage}</p>
              </div>
            ) : null}
          </div>

          <p className="text-[11px] text-[#94a3b8] leading-relaxed">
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
