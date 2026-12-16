import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Database,
  FileText,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useExecutionDetail } from '../../hooks/useExecutions';
import {
  formatDuration,
  formatFullDateTime,
  formatInputMetadataLabel,
  formatMetricLabel,
  formatOperationName,
  getExecutionStatusInfo,
  getExecutionTypeInfo,
  resolveKnowledgeBaseName,
} from '../../lib/executionUtils';
import type { KnowledgeBaseResponse } from '../../types/api';
import {
  buttonStyles,
  CopyButton,
  InfoHelp,
  JsonViewer,
  Skeleton,
  StatusIndicator,
  Tooltip,
} from '../ui';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';

export interface ExecutionDetailDrawerProps {
  executionId: string | null;
  onClose: () => void;
  knowledgeBaseMap: Map<string, KnowledgeBaseResponse>;
  isKbLoading?: boolean;
}

function formatReadableValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '—';
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  if (typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => formatReadableValue(item)).join(', ');
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function ExecutionDetailDrawer({
  executionId,
  onClose,
  knowledgeBaseMap,
  isKbLoading = false,
}: ExecutionDetailDrawerProps) {
  const open = Boolean(executionId);
  const titleId = useId();
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [showRawInput, setShowRawInput] = useState(false);
  const [showRawError, setShowRawError] = useState(false);

  const detailQuery = useExecutionDetail(executionId);

  useEffect(() => {
    setShowRawInput(false);
    setShowRawError(false);
  }, [executionId]);

  useEffect(() => {
    if (!open) {
      return;
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const timer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown);
      if (previousFocusRef.current && document.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus();
      }
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const detail = detailQuery.data;
  const typeInfo = detail ? getExecutionTypeInfo(detail.executionType) : null;
  const statusInfo = detail ? getExecutionStatusInfo(detail.status) : null;
  const kbResolution = detail
    ? resolveKnowledgeBaseName(detail.knowledgeBaseId, knowledgeBaseMap, isKbLoading)
    : null;

  const metricEntries = detail ? Object.entries(detail.metrics ?? {}) : [];
  const inputEntries = detail ? Object.entries(detail.inputMetadata ?? {}) : [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-[#020617]/75"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-[rgba(148,163,184,0.22)] bg-[#0f172a] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[rgba(148,163,184,0.14)] px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                Execution Details
              </span>
              {typeInfo ? (
                <Tooltip content={`Technical execution type: ${typeInfo.technicalName}`}>
                  <span className="rounded border border-[rgba(148,163,184,0.22)] bg-[#131c31] px-2 py-0.5 text-[11px] text-[#cbd5e1]">
                    {typeInfo.label}
                  </span>
                </Tooltip>
              ) : null}
              {statusInfo ? (
                <StatusIndicator status={statusInfo.tone} label={statusInfo.label} />
              ) : null}
            </div>

            <h2 id={titleId} className="text-base font-semibold text-[#f8fafc] break-words">
              {detail ? formatOperationName(detail.operationName) : 'Loading execution…'}
            </h2>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close execution details"
            className="rounded-md p-1.5 text-[#94a3b8] hover:bg-[rgba(148,163,184,0.1)] hover:text-[#f8fafc] transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {detailQuery.isPending ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          ) : null}

          {detailQuery.isError ? (
            <FriendlyErrorCard
              error={detailQuery.error}
              resourceLabel="Execution details"
              onRetry={() => {
                void detailQuery.refetch();
              }}
            />
          ) : null}

          {detail ? (
            <>
              {/* Persistent Workflow Deep Link */}
              {detail.workflowRunId ? (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-[rgba(129,140,248,0.34)] bg-[rgba(129,140,248,0.1)] px-4 py-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs font-semibold text-[#e0e7ff]">
                      Persistent Workflow Run Linked
                    </div>
                    <p className="text-xs text-[#c7d2fe]/85">
                      Inspect step-by-step progress, inputs/outputs, and cancellation controls.
                    </p>
                  </div>
                  <Link
                    to={`/workflows/runs/${detail.workflowRunId}`}
                    onClick={onClose}
                    className={buttonStyles({ variant: 'primary', size: 'sm' })}
                  >
                    <span>View Full Workflow Run</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              ) : null}

              {/* Error Banner */}
              {detail.error ? (
                <div className="rounded-lg border border-[rgba(244,63,94,0.34)] bg-[rgba(244,63,94,0.08)] p-4 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="h-4 w-4 text-[#f43f5e] mt-0.5 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-xs font-semibold text-[#ffe4e6]">
                          Execution Did Not Complete Successfully
                        </h3>
                        <span className="rounded border border-[rgba(244,63,94,0.3)] bg-[rgba(244,63,94,0.14)] px-1.5 py-0.5 font-mono text-[11px] text-[#fda4af]">
                          {detail.error.code}
                        </span>
                      </div>
                      <p className="text-xs text-[#fecdd3] leading-relaxed">
                        {detail.error.message}
                      </p>
                    </div>
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowRawError((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#fda4af] hover:text-[#ffe4e6] cursor-pointer"
                    >
                      {showRawError ? (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {showRawError ? 'Hide raw error object' : 'Inspect raw error object'}
                    </button>
                    {showRawError ? (
                      <div className="mt-2">
                        <JsonViewer data={detail.error} title="Sanitized Error Payload" />
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Overview Metadata Grid */}
              <section aria-label="Overview metadata" className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                  Overview
                </h3>

                <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#131c31] p-4 grid gap-3 sm:grid-cols-2 text-xs">
                  <div>
                    <div className="text-[#94a3b8] flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Time Taken</span>
                    </div>
                    <div className="mt-1 font-mono text-sm font-medium text-[#f8fafc]">
                      {formatDuration(detail.durationMs)}
                    </div>
                  </div>

                  <div>
                    <div className="text-[#94a3b8] flex items-center gap-1.5">
                      <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>AI Model</span>
                    </div>
                    <div className="mt-1 font-mono text-xs text-[#e2e8f0] break-all">
                      {detail.model ?? 'Not applicable'}
                    </div>
                  </div>

                  <div>
                    <div className="text-[#94a3b8] flex items-center gap-1.5">
                      <Database className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Knowledge Base</span>
                    </div>
                    <div className="mt-1 text-xs text-[#e2e8f0]">
                      {kbResolution ? (
                        <span
                          className={
                            kbResolution.isDeletedOrMissing
                              ? 'text-[#fbbf24]'
                              : undefined
                          }
                        >
                          {kbResolution.label}
                        </span>
                      ) : (
                        '—'
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="text-[#94a3b8]">Execution ID</div>
                    <div className="mt-1 flex items-center gap-2">
                      <code className="font-mono text-[11px] text-[#cbd5e1] truncate">
                        {detail.id}
                      </code>
                      <CopyButton value={detail.id} label="Copy" />
                    </div>
                  </div>

                  <div>
                    <div className="text-[#94a3b8]">Created</div>
                    <div className="mt-0.5 text-[#cbd5e1]">
                      {formatFullDateTime(detail.createdAt)}
                    </div>
                  </div>

                  <div>
                    <div className="text-[#94a3b8]">Started / Completed</div>
                    <div className="mt-0.5 text-[#cbd5e1]">
                      {formatFullDateTime(detail.startedAt)} {' -> '}{' '}
                      {formatFullDateTime(detail.completedAt)}
                    </div>
                  </div>
                </div>
              </section>

              {/* Result Preview */}
              <section aria-label="Result preview" className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8] flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Result Preview</span>
                  </h3>
                  <span className="text-[11px] text-[#94a3b8]">
                    Preview only — truncated by server at 400 characters
                  </span>
                </div>

                <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0b1120] p-3.5">
                  {detail.outputPreview ? (
                    <div className="space-y-2">
                      <p className="text-xs text-[#e2e8f0] whitespace-pre-wrap break-words leading-relaxed">
                        {detail.outputPreview}
                      </p>
                      <div className="flex justify-end">
                        <CopyButton value={detail.outputPreview} label="Copy Preview" />
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-[#64748b] italic">
                      No result preview recorded for this execution.
                    </p>
                  )}
                </div>
              </section>

              {/* Execution Metrics */}
              <section aria-label="Execution metrics" className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                  <span>Execution Metrics</span>
                  <InfoHelp topicId="executionMetadata" />
                </h3>

                {metricEntries.length > 0 ? (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {metricEntries.map(([key, value]) => (
                      <div
                        key={key}
                        className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-3 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs text-[#cbd5e1] truncate">
                            {formatMetricLabel(key)}
                          </div>
                          <div className="font-mono text-[10px] text-[#64748b] truncate">
                            {key}
                          </div>
                        </div>
                        <span className="font-mono text-xs font-semibold text-[#f8fafc] shrink-0">
                          {formatReadableValue(value)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#64748b]">
                    No additional metrics recorded for this execution.
                  </p>
                )}
              </section>

              {/* Input Details */}
              <section aria-label="Input details" className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                    <span>Input Details</span>
                    <InfoHelp topicId="inputMetadata" />
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowRawInput((prev) => !prev)}
                    aria-expanded={showRawInput}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
                  >
                    {showRawInput ? (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {showRawInput ? 'Hide JSON' : 'Technical JSON'}
                  </button>
                </div>

                {inputEntries.length > 0 ? (
                  <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#131c31] divide-y divide-[rgba(148,163,184,0.1)]">
                    {inputEntries.map(([key, value]) => (
                      <div
                        key={key}
                        className="px-3.5 py-2.5 flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4 text-xs"
                      >
                        <div className="shrink-0">
                          <span className="text-[#94a3b8]">
                            {formatInputMetadataLabel(key)}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-[#e2e8f0] break-words sm:text-right">
                          {formatReadableValue(value)}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#64748b]">No safe input details recorded.</p>
                )}

                {showRawInput ? (
                  <JsonViewer data={detail.inputMetadata} title="Raw inputMetadata" />
                ) : null}
              </section>
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
