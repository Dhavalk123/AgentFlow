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
  const [showRawRecord, setShowRawRecord] = useState(false);

  const detailQuery = useExecutionDetail(executionId);

  useEffect(() => {
    setShowRawInput(false);
    setShowRawError(false);
    setShowRawRecord(false);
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
        className="fixed inset-0 bg-[#0F172A]/40 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-[#E2E8F0] bg-[#FFFFFF] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                Execution Details
              </span>
              {typeInfo ? (
                <Tooltip content={`Technical execution type: ${typeInfo.technicalName}`}>
                  <span className="rounded-lg border border-[#E2E8F0] bg-[#F0F2F8] px-2 py-0.5 text-[11px] font-medium text-[#334155]">
                    {typeInfo.label}
                  </span>
                </Tooltip>
              ) : null}
              {statusInfo ? (
                <StatusIndicator status={statusInfo.tone} label={statusInfo.label} />
              ) : null}
            </div>

            <h2 id={titleId} className="text-base font-semibold text-[#1E293B] break-words">
              {detail ? formatOperationName(detail.operationName) : 'Loading execution…'}
            </h2>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close execution details"
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F0F2F8] hover:text-[#1E293B] transition-colors cursor-pointer shrink-0"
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
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#C7D2FE] bg-[#EDE9FE]/70 px-4 py-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs font-semibold text-[#312E81]">
                      Persistent Workflow Run Linked
                    </div>
                    <p className="text-xs text-[#4338CA]">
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
                <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="h-4 w-4 text-[#E11D48] mt-0.5 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-xs font-semibold text-[#881337]">
                          Execution Did Not Complete Successfully
                        </h3>
                        <span className="rounded border border-[#FECDD3] bg-[#FFE4E6] px-1.5 py-0.5 font-mono text-[11px] text-[#BE123C]">
                          {detail.error.code}
                        </span>
                      </div>
                      <p className="text-xs text-[#9F1239] leading-relaxed">
                        {detail.error.message}
                      </p>
                    </div>
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowRawError((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#BE123C] hover:text-[#881337] cursor-pointer"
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
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                  Overview
                </h3>

                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 grid gap-3 sm:grid-cols-2 text-xs">
                  <div>
                    <div className="text-[#64748B] flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Time Taken</span>
                    </div>
                    <div className="mt-1 font-mono text-sm font-medium text-[#1E293B]">
                      {formatDuration(detail.durationMs)}
                    </div>
                  </div>

                  <div>
                    <div className="text-[#64748B] flex items-center gap-1.5">
                      <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>AI Model</span>
                    </div>
                    <div className="mt-1 font-mono text-xs text-[#1E293B] break-all">
                      {detail.model ?? 'Not applicable'}
                    </div>
                  </div>

                  <div>
                    <div className="text-[#64748B] flex items-center gap-1.5">
                      <Database className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Knowledge Base</span>
                    </div>
                    <div className="mt-1 text-xs text-[#1E293B]">
                      {kbResolution ? (
                        <span
                          className={
                            kbResolution.isDeletedOrMissing
                              ? 'text-[#B45309] font-medium'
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
                    <div className="text-[#64748B]">Execution ID</div>
                    <div className="mt-1 flex items-center gap-2">
                      <code className="font-mono text-[11px] text-[#334155] truncate">
                        {detail.id}
                      </code>
                      <CopyButton value={detail.id} label="Copy" />
                    </div>
                  </div>

                  <div>
                    <div className="text-[#64748B]">Created</div>
                    <div className="mt-0.5 text-[#334155]">
                      {formatFullDateTime(detail.createdAt)}
                    </div>
                  </div>

                  <div>
                    <div className="text-[#64748B]">Started / Completed</div>
                    <div className="mt-0.5 text-[#334155]">
                      {formatFullDateTime(detail.startedAt)} {' -> '}{' '}
                      {formatFullDateTime(detail.completedAt)}
                    </div>
                  </div>
                </div>
              </section>

              {/* Result Preview */}
              <section aria-label="Result preview" className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B] flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Result Preview</span>
                  </h3>
                  <span className="text-[11px] text-[#64748B]">
                    Preview only — truncated by server at 400 characters
                  </span>
                </div>

                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                  {detail.outputPreview ? (
                    <div className="space-y-2">
                      <p className="text-xs text-[#1E293B] whitespace-pre-wrap break-words leading-relaxed">
                        {detail.outputPreview}
                      </p>
                      <div className="flex justify-end">
                        <CopyButton value={detail.outputPreview} label="Copy Preview" />
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-[#64748B] italic">
                      No result preview recorded for this execution.
                    </p>
                  )}
                </div>
              </section>

              {/* Execution Metrics */}
              <section aria-label="Execution metrics" className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                  <span>Execution Metrics</span>
                  <InfoHelp topicId="executionMetadata" />
                </h3>

                {metricEntries.length > 0 ? (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {metricEntries.map(([key, value]) => (
                      <div
                        key={key}
                        className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs text-[#334155] truncate">
                            {formatMetricLabel(key)}
                          </div>
                          <div className="font-mono text-[10px] text-[#64748B] truncate">
                            {key}
                          </div>
                        </div>
                        <span className="font-mono text-xs font-semibold text-[#1E293B] shrink-0">
                          {formatReadableValue(value)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#64748B]">
                    No additional metrics recorded for this execution.
                  </p>
                )}
              </section>

              {/* Input Details */}
              <section aria-label="Input details" className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                    <span>Input Details</span>
                    <InfoHelp topicId="inputMetadata" />
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowRawInput((prev) => !prev)}
                    aria-expanded={showRawInput}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#635BDB] hover:text-[#5145CD] cursor-pointer"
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
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] divide-y divide-[#E2E8F0]">
                    {inputEntries.map(([key, value]) => (
                      <div
                        key={key}
                        className="px-3.5 py-2.5 flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4 text-xs"
                      >
                        <div className="shrink-0">
                          <span className="text-[#64748B]">
                            {formatInputMetadataLabel(key)}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-[#1E293B] break-words sm:text-right">
                          {formatReadableValue(value)}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#64748B]">No safe input details recorded.</p>
                )}

                {showRawInput ? (
                  <JsonViewer data={detail.inputMetadata} title="Raw inputMetadata" />
                ) : null}
              </section>

              {/* Full Execution Payload Inspection */}
              <section aria-label="Technical raw execution JSON" className="border-t border-[#E2E8F0] pt-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                    <span>Raw Execution Record</span>
                    <InfoHelp topicId="rawJson" />
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowRawRecord((prev) => !prev)}
                    aria-expanded={showRawRecord}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#635BDB] hover:text-[#5145CD] cursor-pointer"
                  >
                    {showRawRecord ? (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {showRawRecord ? 'Hide Full JSON' : 'Inspect Full JSON'}
                  </button>
                </div>

                {showRawRecord ? (
                  <JsonViewer data={detail} title="ExecutionDetailResponse JSON" />
                ) : null}
              </section>
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
