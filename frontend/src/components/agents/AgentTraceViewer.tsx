import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Wrench } from 'lucide-react';
import { getToolPresentation } from '../../lib/agentUtils';
import { formatDuration } from '../../lib/executionUtils';
import type { AgentTraceStepSchema } from '../../types/api';
import { JsonViewer, StatusIndicator } from '../ui';

export interface AgentTraceViewerProps {
  trace: AgentTraceStepSchema[];
  emptyMessage?: string;
}

export function AgentTraceViewer({
  trace,
  emptyMessage = 'No tool calls were recorded during this run. The model responded directly.',
}: AgentTraceViewerProps) {
  const [expandedSteps, setExpandedSteps] = useState<Record<number, boolean>>({});

  if (trace.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[rgba(148,163,184,0.2)] bg-[#0b1120]/50 px-4 py-3 text-xs text-[#94a3b8]">
        {emptyMessage}
      </div>
    );
  }

  const toggleStep = (stepNumber: number) => {
    setExpandedSteps((prev) => ({ ...prev, [stepNumber]: !prev[stepNumber] }));
  };

  return (
    <div className="space-y-2.5">
      {trace.map((entry, idx) => {
        const keyNum = entry.step ?? idx + 1;
        const expanded = Boolean(expandedSteps[keyNum]);
        const toolMeta = getToolPresentation(entry.toolName);

        return (
          <div
            key={`${keyNum}-${entry.toolName}-${idx}`}
            className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] overflow-hidden"
          >
            <div className="p-3.5 space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                  <span className="rounded bg-[#131c31] border border-[rgba(148,163,184,0.22)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#cbd5e1]">
                    Tool #{entry.step}
                  </span>
                  <span className="font-mono text-[11px] text-[#94a3b8]">
                    Step {entry.iteration}
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#f8fafc]">
                    <Wrench className="h-3.5 w-3.5 text-[#818cf8] shrink-0" aria-hidden="true" />
                    <span>{toolMeta.friendlyName}</span>
                  </span>
                  <code className="rounded bg-[#0b1120] border border-[rgba(148,163,184,0.16)] px-1.5 py-0.5 font-mono text-[11px] text-[#94a3b8]">
                    {entry.toolName}
                  </code>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <StatusIndicator
                    status={entry.status}
                    label={
                      entry.status === 'completed'
                        ? 'Completed'
                        : entry.status === 'timed_out'
                          ? 'Timed Out'
                          : 'Failed'
                    }
                  />
                  <span className="font-mono text-[11px] text-[#94a3b8] tabular-nums">
                    {formatDuration(entry.durationMs)}
                  </span>
                </div>
              </div>

              {entry.resultSummary ? (
                <div className="rounded border border-[rgba(148,163,184,0.12)] bg-[#0b1120] px-3 py-2 text-xs text-[#cbd5e1] break-words leading-relaxed">
                  {entry.resultSummary}
                </div>
              ) : null}

              {entry.error ? (
                <div className="flex items-start gap-2 rounded border border-[rgba(244,63,94,0.3)] bg-[rgba(244,63,94,0.08)] px-3 py-2 text-xs text-[#fecdd3]">
                  <AlertTriangle
                    className="h-3.5 w-3.5 text-[#f43f5e] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <span className="font-mono text-[11px] text-[#fda4af] mr-2">
                      {entry.error.code}
                    </span>
                    <span>{entry.error.message}</span>
                  </div>
                </div>
              ) : null}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => toggleStep(keyNum)}
                  aria-expanded={expanded}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
                >
                  {expanded ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {expanded ? 'Hide Arguments & Raw Step' : 'Inspect Arguments & Raw Step'}
                </button>
              </div>
            </div>

            {expanded ? (
              <div className="border-t border-[rgba(148,163,184,0.14)] bg-[#0b1120]/60 p-3.5 grid gap-3 lg:grid-cols-2">
                <JsonViewer data={entry.arguments} title="Sanitized Tool Arguments" />
                <JsonViewer data={entry} title={`Raw Trace Step #${entry.step}`} />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
