import { ArrowRight, CheckCircle2, RefreshCw, Server } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorState,
  JsonViewer,
  PageHeader,
  Skeleton,
  StatusIndicator,
} from '../components/ui';
import { useBackendHealth } from '../hooks/useBackendHealth';
import { NAVIGATION_GROUPS } from '../lib/navigation';

export function OverviewPage() {
  const health = useBackendHealth();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workspace Overview"
        description="Module 13A foundation shell for AgentFlow's AI workflow engineering workspace."
        badge={<StatusIndicator status="accent" label="Foundation Active" showDot={false} />}
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={health.isFetching}
            onClick={health.refetch}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Check Backend
          </Button>
        }
      />

      <Card variant="elevated">
        <CardHeader>
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[rgba(148,163,184,0.2)] bg-[#0f172a] text-[#818cf8]">
              <Server className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div>
              <CardTitle>FastAPI Backend Connectivity</CardTitle>
              <CardDescription>
                Live health verification via <code className="font-mono text-xs">GET /api/health</code>.
                Confirms HTTP server reachability only; PostgreSQL and Gemini are checked per operation.
              </CardDescription>
            </div>
          </div>

          <StatusIndicator
            status={health.connectionState}
            label={
              health.connectionState === 'connected'
                ? 'Connected'
                : health.connectionState === 'checking'
                  ? 'Checking'
                  : health.connectionState === 'disconnected'
                    ? 'Disconnected'
                    : 'Backend Error'
            }
          />
        </CardHeader>

        <CardContent className="space-y-4">
          {health.connectionState === 'checking' ? (
            <div className="space-y-2.5">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : null}

          {health.connectionState === 'connected' && health.data ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-lg border border-[rgba(16,185,129,0.25)] bg-[rgba(16,185,129,0.07)] p-3.5 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#6ee7b7]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{health.data.message}</span>
                </div>
                <dl className="grid grid-cols-2 gap-2 text-xs pt-1">
                  <div>
                    <dt className="text-[#94a3b8]">Round-trip Latency</dt>
                    <dd className="font-mono text-[#e2e8f0] mt-0.5">
                      {health.latencyMs ?? '—'} ms
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#94a3b8]">Server Timestamp</dt>
                    <dd className="font-mono text-[#e2e8f0] mt-0.5 truncate">
                      {health.data.timestamp}
                    </dd>
                  </div>
                </dl>
              </div>

              <JsonViewer data={health.data} title="GET /api/health" maxHeightClassName="max-h-36" />
            </div>
          ) : null}

          {health.connectionState === 'disconnected' ||
          health.connectionState === 'unexpected_error' ? (
            <ErrorState
              title={
                health.connectionState === 'disconnected'
                  ? 'Backend Server Unreachable'
                  : 'Unexpected Health Response'
              }
              message={
                health.errorMessage ??
                'Unable to verify the FastAPI backend. Ensure python run.py is running on port 5000.'
              }
              code={health.errorCode}
              onRetry={health.refetch}
              retryLabel="Retry health check"
            />
          ) : null}
        </CardContent>
      </Card>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
            Workspace Modules & Implementation Roadmap
          </h2>
          <span className="text-xs text-[#64748b]">
            Live execution telemetry arrives in Phase 13B
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {NAVIGATION_GROUPS.flatMap((group) =>
            group.items
              .filter((item) => item.path !== '/')
              .map((item) => {
                const Icon = item.icon;
                return (
                  <Link key={item.id} to={item.path} className="block group">
                    <Card variant="interactive" className="h-full">
                      <CardContent className="p-4 flex flex-col justify-between h-full gap-4">
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[rgba(148,163,184,0.18)] bg-[#131c31] text-[#818cf8]">
                              <Icon className="h-4 w-4" aria-hidden="true" />
                            </div>
                            {item.plannedPhase ? (
                              <span className="rounded border border-[rgba(148,163,184,0.18)] bg-[#0b1120] px-2 py-0.5 font-mono text-[11px] text-[#94a3b8]">
                                {item.plannedPhase}
                              </span>
                            ) : null}
                          </div>

                          <div>
                            <h3 className="text-sm font-semibold text-[#f1f5f9] group-hover:text-[#c7d2fe] transition-colors">
                              {item.label}
                            </h3>
                            <p className="mt-1 text-xs text-[#94a3b8] leading-relaxed">
                              {item.description}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 text-xs font-medium text-[#818cf8]">
                          <span>Open module shell</span>
                          <ArrowRight
                            className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                            aria-hidden="true"
                          />
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                );
              }),
          )}
        </div>
      </div>
    </div>
  );
}
