import { useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Info } from 'lucide-react';
import { splitAgentSourcesByCitation } from '../../lib/agentUtils';
import { formatSimilarityScore } from '../../lib/knowledgeBaseUtils';
import type { AgentSourceSchema } from '../../types/api';
import { JsonViewer, StatusIndicator } from '../ui';

export interface AgentSourcesPanelProps {
  sources: AgentSourceSchema[];
  sourceReferences: string[];
  highlightedReference?: string | null;
  setCardRef?: (reference: string, el: HTMLDivElement | null) => void;
  contextNote?: string;
}

interface SourceCardItemProps {
  source: AgentSourceSchema;
  highlighted: boolean;
  setRef?: (el: HTMLDivElement | null) => void;
}

function AgentSourceCard({ source, highlighted, setRef }: SourceCardItemProps) {
  const [showRaw, setShowRaw] = useState(false);
  const scoreMeta = formatSimilarityScore(source.score);

  return (
    <div
      ref={setRef}
      tabIndex={-1}
      className={`rounded-xl border p-3 space-y-2 transition-colors ${
        highlighted
          ? 'border-[#635BDB] bg-[#EDE9FE]/55'
          : 'border-[#E2E8F0] bg-[#FFFFFF]'
      }`}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {source.reference ? (
              <span className="rounded border border-[#C7D2FE] bg-[#EDE9FE] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#5145CD]">
                {source.reference}
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#1E293B] break-all">
              <FileText className="h-3.5 w-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
              <span>{source.filename ?? 'Indexed Document'}</span>
            </span>
            {source.chunkIndex !== null && source.chunkIndex !== undefined ? (
              <span className="font-mono text-[11px] text-[#64748B]">
                Segment #{source.chunkIndex}
              </span>
            ) : null}
            {source.cited ? (
              <StatusIndicator status="completed" label="Cited" showDot={false} />
            ) : (
              <StatusIndicator status="neutral" label="Retrieved Only" showDot={false} />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-[#64748B]">
            {source.documentId ? <span>Doc: {source.documentId.slice(0, 8)}…</span> : null}
            {source.chunkId ? <span>Chunk: {source.chunkId.slice(0, 8)}…</span> : null}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {source.score !== null && source.score !== undefined ? (
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[11px] ${scoreMeta.toneClassName}`}
            >
              {scoreMeta.numericLabel}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => setShowRaw((prev) => !prev)}
            aria-expanded={showRaw}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#635BDB] hover:text-[#5145CD] cursor-pointer"
          >
            {showRaw ? (
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            )}
            <span>Details</span>
          </button>
        </div>
      </div>

      {showRaw ? (
        <JsonViewer data={source} title={`${source.reference ?? 'Source'} Metadata`} />
      ) : null}
    </div>
  );
}

export function AgentSourcesPanel({
  sources,
  sourceReferences,
  highlightedReference,
  setCardRef,
  contextNote,
}: AgentSourcesPanelProps) {
  const [showUncited, setShowUncited] = useState(false);

  if (sources.length === 0) {
    return null;
  }

  const { citedSources, retrievedOnlySources } = splitAgentSourcesByCitation(sources);

  return (
    <div className="space-y-4">
      {citedSources.length === 0 && sourceReferences.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-[#475569]">
          <Info className="h-3.5 w-3.5 text-[#635BDB] shrink-0" aria-hidden="true" />
          <span>
            Tools retrieved {sources.length} document{' '}
            {sources.length === 1 ? 'source' : 'sources'}, but no explicit{' '}
            <code className="font-mono">[Source N]</code> citations appear in the final output.
          </span>
        </div>
      ) : null}

      {citedSources.length > 0 ? (
        <div className="space-y-2.5">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
            Sources Cited in Final Output ({citedSources.length})
          </h4>
          <div className="space-y-2">
            {citedSources.map((src, idx) => (
              <AgentSourceCard
                key={src.chunkId ?? src.reference ?? idx}
                source={src}
                highlighted={Boolean(highlightedReference && src.reference === highlightedReference)}
                setRef={
                  src.reference && setCardRef
                    ? (el) => setCardRef(src.reference!, el)
                    : undefined
                }
              />
            ))}
          </div>
        </div>
      ) : null}

      {retrievedOnlySources.length > 0 ? (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowUncited((prev) => !prev)}
            aria-expanded={showUncited}
            className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#64748B] hover:text-[#1E293B] cursor-pointer"
          >
            {showUncited ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Retrieved by Tools (Not Cited in Final Output) ({retrievedOnlySources.length})</span>
          </button>

          {showUncited ? (
            <div className="space-y-2">
              {retrievedOnlySources.map((src, idx) => (
                <AgentSourceCard
                  key={src.chunkId ?? src.reference ?? idx}
                  source={src}
                  highlighted={Boolean(
                    highlightedReference && src.reference === highlightedReference,
                  )}
                  setRef={
                    src.reference && setCardRef
                      ? (el) => setCardRef(src.reference!, el)
                      : undefined
                  }
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <p className="text-[11px] text-[#64748B] flex items-center gap-1.5">
        <Info className="h-3.5 w-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
        <span>
          {contextNote ??
            'Citations reflect passages referenced by the model during execution; always verify important facts against the original document.'}
        </span>
      </p>
    </div>
  );
}
