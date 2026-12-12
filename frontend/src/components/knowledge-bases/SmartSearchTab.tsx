import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Search,
  Settings2,
} from 'lucide-react';
import { useSearchKnowledgeBase } from '../../hooks/useKnowledgeBases';
import { isApiError } from '../../api';
import {
  DEFAULT_TOP_K,
  formatSimilarityScore,
  MAX_KB_TEXT_QUERY_LENGTH,
  MAX_TOP_K,
  validateSearchOrAskInput,
} from '../../lib/knowledgeBaseUtils';
import type { KnowledgeBaseSearchResponse } from '../../types/api';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  EmptyState,
  Input,
  JsonViewer,
  LoadingSpinner,
  Textarea,
  Tooltip,
} from '../ui';

export interface SmartSearchTabProps {
  kbId: string;
  documentCount: number;
}

export function SmartSearchTab({ kbId, documentCount }: SmartSearchTabProps) {
  const searchMutation = useSearchKnowledgeBase(kbId);
  const abortRef = useRef<AbortController | null>(null);

  const [queryText, setQueryText] = useState('');
  const [topKInput, setTopKInput] = useState(String(DEFAULT_TOP_K));
  const [minScoreInput, setMinScoreInput] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [validationErrors, setValidationErrors] = useState<{
    text?: string;
    topK?: string;
    minScore?: string;
  }>({});
  const [result, setResult] = useState<KnowledgeBaseSearchResponse | null>(null);
  const [expandedMeta, setExpandedMeta] = useState<Record<string, boolean>>({});

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setResult(null);
    setExpandedMeta({});
    setValidationErrors({});
    searchMutation.reset();
    return () => {
      abortRef.current?.abort();
    };
  }, [kbId]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (searchMutation.isPending) {
      return;
    }

    const check = validateSearchOrAskInput({
      text: queryText,
      textLabel: 'Search query',
      topKInput,
      minScoreInput,
    });
    setValidationErrors(check.errors);
    if (!check.valid) {
      if (check.errors.topK || check.errors.minScore) {
        setShowAdvanced(true);
      }
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await searchMutation.mutateAsync({
        query: check.trimmedText,
        topK: check.topK,
        ...(check.minScore !== undefined ? { minScore: check.minScore } : {}),
      });
      // Guard against stale cross-KB responses if kbId changed mid-flight.
      if (!controller.signal.aborted && response.knowledgeBaseId === kbId) {
        setResult(response);
        setExpandedMeta({});
      }
    } catch (err) {
      if (isApiError(err) && err.isAborted) {
        return;
      }
    }
  };

  return (
    <div className="space-y-6">
      {documentCount === 0 ? (
        <div className="rounded-lg border border-[rgba(245,158,11,0.3)] bg-[rgba(245,158,11,0.08)] px-4 py-3 text-xs text-[#fde68a]">
          This knowledge base has 0 indexed documents. Searches will return empty results until you
          upload a PDF or TXT document in the Documents tab.
        </div>
      ) : null}

      <Card variant="elevated">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Search className="h-4 w-4 text-[#818cf8]" aria-hidden="true" />
              <span>Smart Document Search</span>
            </CardTitle>
            <CardDescription>
              Find matching text segments by meaning (exact pgvector cosine similarity search).
              Runs only when you submit.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <Textarea
              label="Search Query"
              placeholder="e.g., What is the annual paid leave carryover policy?"
              rows={3}
              value={queryText}
              disabled={searchMutation.isPending}
              error={validationErrors.text}
              hint={`${queryText.trim().length.toLocaleString()} / ${MAX_KB_TEXT_QUERY_LENGTH.toLocaleString()} characters`}
              onChange={(e) => {
                setQueryText(e.target.value);
                if (validationErrors.text) {
                  setValidationErrors((prev) => ({ ...prev, text: undefined }));
                }
              }}
            />

            <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a]">
              <button
                type="button"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((prev) => !prev)}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left text-xs font-medium text-[#cbd5e1] hover:text-[#f8fafc] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Settings2 className="h-3.5 w-3.5 text-[#818cf8]" aria-hidden="true" />
                  <span>Advanced Search Settings</span>
                  <span className="font-mono text-[11px] text-[#64748b]">
                    (topK: {topKInput || DEFAULT_TOP_K}
                    {minScoreInput.trim() ? `, minScore: ${minScoreInput.trim()}` : ''})
                  </span>
                </span>
                {showAdvanced ? (
                  <ChevronDown className="h-4 w-4 text-[#94a3b8]" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[#94a3b8]" aria-hidden="true" />
                )}
              </button>

              {showAdvanced ? (
                <div className="border-t border-[rgba(148,163,184,0.12)] p-4 grid gap-4 sm:grid-cols-2">
                  <Input
                    type="number"
                    min={1}
                    max={MAX_TOP_K}
                    step={1}
                    label="Maximum Search Results (topK)"
                    value={topKInput}
                    disabled={searchMutation.isPending}
                    error={validationErrors.topK}
                    hint={`Max matching text segments returned (1–${MAX_TOP_K}, default ${DEFAULT_TOP_K}).`}
                    onChange={(e) => setTopKInput(e.target.value)}
                  />

                  <Input
                    type="number"
                    min={-1}
                    max={1}
                    step="0.05"
                    label="Minimum Relevance Score (minScore, optional)"
                    placeholder="No threshold"
                    value={minScoreInput}
                    disabled={searchMutation.isPending}
                    error={validationErrors.minScore}
                    hint="Optional cosine similarity cutoff in [-1, 1]. Higher values require closer matches."
                    onChange={(e) => setMinScoreInput(e.target.value)}
                  />
                </div>
              ) : null}
            </div>

            {searchMutation.isPending ? (
              <div
                role="status"
                className="flex items-center gap-2.5 rounded-lg border border-[rgba(56,189,248,0.28)] bg-[rgba(56,189,248,0.08)] px-3.5 py-2.5 text-xs text-[#bae6fd]"
              >
                <LoadingSpinner size="sm" label="Searching knowledge base" />
                <span>Generating query representation and searching stored segments…</span>
              </div>
            ) : null}

            {searchMutation.isError && !(isApiError(searchMutation.error) && searchMutation.error.isAborted) ? (
              <FriendlyErrorCard
                error={searchMutation.error}
                resourceLabel="Smart Search"
              />
            ) : null}

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={searchMutation.isPending}
                leftIcon={<Search className="h-4 w-4" />}
              >
                Search Documents
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Search Results */}
      {result && result.knowledgeBaseId === kbId ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                <strong className="font-mono text-[#f8fafc]">{result.totalResults}</strong>{' '}
                matching {result.totalResults === 1 ? 'segment' : 'segments'}
              </span>
              <span className="text-[#64748b]">·</span>
              <span className="text-[#94a3b8]">
                Model: <code className="font-mono text-[#cbd5e1]">{result.model}</code> (
                {result.dimensions}d)
              </span>
            </div>

            <span className="inline-flex items-center gap-1 text-[11px] text-[#94a3b8]">
              <span>Cosine similarity (-1 to 1)</span>
              <Tooltip content="Cosine similarity reflects geometric closeness between query and text segment vectors — not factual truth or calibrated probability.">
                <button
                  type="button"
                  aria-label="About cosine similarity scores"
                  className="text-[#64748b] hover:text-[#cbd5e1] cursor-help"
                >
                  <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </Tooltip>
            </span>
          </div>

          {result.results.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" aria-hidden="true" />}
              title="No matching segments found"
              description="Try rephrasing your query or lowering Minimum Relevance Score in Advanced Search Settings."
            />
          ) : (
            <div className="space-y-3">
              {result.results.map((item, idx) => {
                const scoreMeta = formatSimilarityScore(item.score);
                const isExpanded = Boolean(expandedMeta[item.chunkId]);

                return (
                  <Card key={item.chunkId} variant="elevated">
                    <CardContent className="p-4 space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="rounded bg-[#0f172a] border border-[rgba(148,163,184,0.2)] px-1.5 py-0.5 font-mono text-[11px] text-[#94a3b8]">
                              #{idx + 1}
                            </span>
                            <span className="font-semibold text-[#f8fafc] break-all">
                              {item.filename}
                            </span>
                            <span className="font-mono text-[11px] text-[#94a3b8]">
                              Segment #{item.chunkIndex}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#64748b] font-mono">
                            Offsets {item.startIndex}–{item.endIndex} ({item.characterCount} chars)
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <Tooltip content={`Cosine similarity: ${scoreMeta.numericLabel} (${scoreMeta.descriptor})`}>
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-xs font-medium ${scoreMeta.toneClassName}`}
                            >
                              <span>{scoreMeta.numericLabel}</span>
                              <span className="font-sans text-[11px] opacity-85">
                                · {scoreMeta.descriptor}
                              </span>
                            </span>
                          </Tooltip>
                          <CopyButton value={item.text} label="Copy Text" />
                        </div>
                      </div>

                      <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0b1120] p-3 text-xs text-[#e2e8f0] whitespace-pre-wrap break-words leading-relaxed">
                        {item.text}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94a3b8]">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                          <span>Doc: {item.documentId.slice(0, 8)}…</span>
                          <span>Chunk: {item.chunkId.slice(0, 8)}…</span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedMeta((prev) => ({
                              ...prev,
                              [item.chunkId]: !prev[item.chunkId],
                            }))
                          }
                          aria-expanded={isExpanded}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {isExpanded ? 'Hide Technical Details' : 'Technical Metadata'}
                        </button>
                      </div>

                      {isExpanded ? (
                        <JsonViewer
                          data={{
                            chunkId: item.chunkId,
                            documentId: item.documentId,
                            filename: item.filename,
                            chunkIndex: item.chunkIndex,
                            score: item.score,
                            startIndex: item.startIndex,
                            endIndex: item.endIndex,
                            characterCount: item.characterCount,
                            metadata: item.metadata,
                          }}
                          title="Search Result Metadata"
                        />
                      ) : null}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
