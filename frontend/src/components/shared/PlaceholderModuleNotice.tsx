import type { LucideIcon } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, StatusIndicator } from '../ui';

export interface EndpointRef {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  purpose: string;
}

export interface PlaceholderModuleNoticeProps {
  icon: LucideIcon;
  moduleTitle: string;
  plannedPhase: string;
  summary: string;
  capabilities: string[];
  endpoints: EndpointRef[];
}

export function PlaceholderModuleNotice({
  icon: Icon,
  moduleTitle,
  plannedPhase,
  summary,
  capabilities,
  endpoints,
}: PlaceholderModuleNoticeProps) {
  return (
    <div className="space-y-5">
      <Card variant="elevated">
        <CardHeader>
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[rgba(129,140,248,0.3)] bg-[rgba(129,140,248,0.12)] text-[#818cf8]">
              <Icon className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div>
              <CardTitle>{moduleTitle}</CardTitle>
              <CardDescription>{summary}</CardDescription>
            </div>
          </div>
          <StatusIndicator status="queued" label={plannedPhase} showDot={false} />
        </CardHeader>

        <CardContent className="grid gap-5 md:grid-cols-2">
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
              Planned Workspace Capabilities
            </h3>
            <ul className="space-y-2 text-xs text-[#cbd5e1]">
              {capabilities.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span
                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#818cf8]"
                    aria-hidden="true"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
              Typed API Contracts Ready (Phase 13A)
            </h3>
            <div className="space-y-2">
              {endpoints.map((ep) => (
                <div
                  key={`${ep.method}-${ep.path}`}
                  className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0b1120] px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[rgba(129,140,248,0.15)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#c7d2fe]">
                      {ep.method}
                    </span>
                    <code className="font-mono text-xs text-[#e2e8f0] break-all">
                      {ep.path}
                    </code>
                  </div>
                  <p className="mt-1 text-[11px] text-[#94a3b8]">{ep.purpose}</p>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
