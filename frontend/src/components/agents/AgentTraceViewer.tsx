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
      <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-4 py-3 text-xs text-[#64748B]">
        {emptyMessage}
      </div>
    );
  }

  const toggleStep = (stepNumber: number) => {
    setExpandedSteps((prev) => ({ ...prev, [stepNumber]: !prev[stepNumber] }));
  };

  return (
    <div className="relative pl-5 space-y-3 before:content-[''] before:absolute before:left-[9px] before:top-3 before:bottom-3 before:w-[2px] before:bg-[#E2E8F0]">
      {trace.map((entry, idx) => {
        const keyNum = entry.step ?? idx + 1;
        const expanded = Boolean(expandedSteps[keyNum]);
        const toolMeta = getToolPresentation(entry.toolName);
        const dotClass =
          entry.status === 'completed'
            ? 'border-[#A7F3D0] bg-[#D1FAE5] text-[#047857]'
            : entry.status === 'timed_out'
              ? 'border-[#FDE68A] bg-[#FEF3C7] text-[#B45309]'
              : 'border-[#FECDD3] bg-[#FFE4E6] text-[#BE123C]';

        return (
          <div key={`${keyNum}-${entry.toolName}-${idx}`} className="relative">
            <span
              aria-hidden="true"
              className={`absolute -left-5 top-3.5 flex h-5 w-5 items-center justify-center rounded-full border font-mono text-[10px] font-semibold ${dotClass}`}
            >
              {entry.step}
            </span>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="p-3.5 space-y-2">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                    <span className="rounded-md bg-[#F0F2F8] border border-[#E2E8F0] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#334155]">
                      Tool #{entry.step}
                    </span>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      Step {entry.iteration}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#1E293B]">
                      <Wrench className="h-3.5 w-3.5 text-[#635BDB] shrink-0" aria-hidden="true" />
                      <span>{toolMeta.friendlyName}</span>
                    </span>
                    <code className="rounded bg-[#F8FAFC] border border-[#E2E8F0] px-1.5 py-0.5 font-mono text-[11px] text-[#475569]">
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
                    <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                      {formatDuration(entry.durationMs)}
                    </span>
                  </div>
                </div>

                {entry.resultSummary ? (
                  <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-[#334155] break-words leading-relaxed">
                    {entry.resultSummary}
                  </div>
                ) : null}

                {entry.error ? (
                  <div className="flex items-start gap-2 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-xs text-[#9F1239]">
                    <AlertTriangle
                      className="h-3.5 w-3.5 text-[#E11D48] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <span className="font-mono text-[11px] text-[#BE123C] mr-2">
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
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#635BDB] hover:text-[#5145CD] cursor-pointer"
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
                <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] p-3.5 grid gap-3 lg:grid-cols-2">
                  <JsonViewer data={entry.arguments} title="Sanitized Tool Arguments" />
                  <JsonViewer data={entry} title={`Raw Trace Step #${entry.step}`} />
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
