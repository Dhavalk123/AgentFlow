import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  RefreshCw,
  Wrench,
} from 'lucide-react';
import { useTools } from '../../hooks/useAgents';
import { extractToolParameters, getToolPresentation } from '../../lib/agentUtils';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  InfoHelp,
  JsonViewer,
  Skeleton,
  StatusIndicator,
} from '../ui';

export function AvailableToolsTab() {
  const toolsQuery = useTools();
  const [expandedSchemas, setExpandedSchemas] = useState<Record<string, boolean>>({});

  const tools = toolsQuery.data?.tools ?? [];

  const toggleSchema = (toolName: string) => {
    setExpandedSchemas((prev) => ({ ...prev, [toolName]: !prev[toolName] }));
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-[#818cf8]" aria-hidden="true" />
              <span>Available AI Tools</span>
              <InfoHelp topicId="availableTools" />
              {toolsQuery.data ? (
                <StatusIndicator
                  status="accent"
                  label={`${toolsQuery.data.totalTools} registered`}
                  showDot={false}
                />
              ) : null}
            </CardTitle>
            <CardDescription>
              Registered backend capabilities exposed to Single AI Agents and Multi-Agent
              Teams. Tools that access documents activate only when a knowledge base is linked.
            </CardDescription>
          </div>

          <Button
            variant="secondary"
            size="sm"
            loading={toolsQuery.isFetching}
            onClick={() => {
              void toolsQuery.refetch();
            }}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </CardHeader>

        <CardContent>
          {toolsQuery.isPending && tools.length === 0 ? (
            <div className="grid gap-4 md:grid-cols-2">
              {Array.from({ length: 4 }).map((_, idx) => (
                <Card key={idx}>
                  <CardContent className="p-4 space-y-3">
                    <Skeleton className="h-5 w-40" />
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-8 w-full" />
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : null}

          {toolsQuery.isError && tools.length === 0 ? (
            <FriendlyErrorCard
              error={toolsQuery.error}
              resourceLabel="Available tools registry"
              onRetry={() => {
                void toolsQuery.refetch();
              }}
            />
          ) : null}

          {!toolsQuery.isPending && !toolsQuery.isError && tools.length === 0 ? (
            <EmptyState
              icon={<Wrench className="h-5 w-5" aria-hidden="true" />}
              title="No AI tools registered"
              description="The backend tool registry returned zero tools."
            />
          ) : null}

          {tools.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2">
              {tools.map((tool) => {
                const presentation = getToolPresentation(tool.name);
                const params = extractToolParameters(tool);
                const expanded = Boolean(expandedSchemas[tool.name]);

                return (
                  <Card key={tool.name} variant="elevated" className="flex flex-col justify-between">
                    <CardContent className="p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <h3 className="text-sm font-semibold text-[#f8fafc]">
                            {presentation.friendlyName}
                          </h3>
                          <code className="inline-block rounded bg-[#0b1120] border border-[rgba(148,163,184,0.18)] px-1.5 py-0.5 font-mono text-[11px] text-[#94a3b8]">
                            {tool.name}
                          </code>
                        </div>

                        {tool.requiresKnowledgeBase ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[rgba(129,140,248,0.35)] bg-[rgba(129,140,248,0.12)] px-2.5 py-0.5 text-[11px] font-medium text-[#c7d2fe]">
                            <Database className="h-3 w-3" aria-hidden="true" />
                            <span>Requires Documents</span>
                          </span>
                        ) : (
                          <StatusIndicator
                            status="completed"
                            label="General Tool"
                            showDot={false}
                          />
                        )}
                      </div>

                      <p className="text-xs text-[#cbd5e1] leading-relaxed">
                        {tool.description}
                      </p>

                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0b1120]/70 px-3 py-2 text-[11px] text-[#94a3b8]">
                        <span className="font-medium text-[#cbd5e1]">Use case: </span>
                        {presentation.exampleSummary.replace(/^Example:\s*/i, '')}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                        <span className="text-[#94a3b8]">
                          Parameters:{' '}
                          <strong className="font-mono text-[#e2e8f0]">
                            {params.filter((p) => p.required).length}
                          </strong>{' '}
                          required ·{' '}
                          <strong className="font-mono text-[#e2e8f0]">
                            {params.filter((p) => !p.required).length}
                          </strong>{' '}
                          optional
                        </span>

                        <button
                          type="button"
                          onClick={() => toggleSchema(tool.name)}
                          aria-expanded={expanded}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
                        >
                          {expanded ? (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {expanded ? 'Hide Parameters & Schema' : 'Parameters & Schema'}
                        </button>
                      </div>

                      {expanded ? (
                        <div className="space-y-3 pt-2 border-t border-[rgba(148,163,184,0.14)]">
                          {params.length > 0 ? (
                            <div className="space-y-2">
                              {params.map((p) => (
                                <div
                                  key={p.name}
                                  className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] p-2.5 text-xs space-y-1"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <code className="font-mono text-[#f8fafc] font-semibold">
                                        {p.name}
                                      </code>
                                      <span className="rounded bg-[#131c31] px-1.5 py-0.5 font-mono text-[10px] text-[#94a3b8]">
                                        {p.typeLabel}
                                      </span>
                                    </div>
                                    <span
                                      className={`text-[10px] font-semibold uppercase tracking-wider ${
                                        p.required ? 'text-[#fda4af]' : 'text-[#94a3b8]'
                                      }`}
                                    >
                                      {p.required ? 'Required' : 'Optional'}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#cbd5e1]">
                                    {p.description}
                                  </p>
                                  {p.constraints.length > 0 ? (
                                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                                      {p.constraints.map((c) => (
                                        <span
                                          key={c}
                                          className="rounded border border-[rgba(148,163,184,0.16)] bg-[#0b1120] px-1.5 py-0.5 font-mono text-[10px] text-[#94a3b8]"
                                        >
                                          {c}
                                        </span>
                                      ))}
                                    </div>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          ) : null}

                          <JsonViewer
                            data={tool.inputSchema}
                            title={`${tool.name} Input JSON Schema`}
                          />
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
