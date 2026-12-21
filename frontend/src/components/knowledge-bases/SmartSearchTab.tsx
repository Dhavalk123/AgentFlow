import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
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
  InfoHelp,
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
        <div className="rounded-xl border border-[#FED7AA] bg-[#FFEDD5]/75 px-4 py-3 text-xs text-[#9A3412]">
          This knowledge base has 0 indexed documents. Searches will return empty results until you
          upload a PDF or TXT document in the Documents tab.
        </div>
      ) : null}

      <Card variant="elevated">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EDE9FE] text-[#635BDB]">
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>Smart Document Search</span>
              <InfoHelp topicId="semanticSearch" />
            </CardTitle>
            <CardDescription>
              Find matching document segments by meaning using semantic vector search. Runs only
              when you submit.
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

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
              <button
                type="button"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((prev) => !prev)}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left text-xs font-medium text-[#334155] hover:text-[#1E293B] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Settings2 className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                  <span>Advanced Search Settings</span>
                  <span className="font-mono text-[11px] text-[#64748B]">
                    (Max {topKInput || DEFAULT_TOP_K} results
                    {minScoreInput.trim() ? `, min relevance ${minScoreInput.trim()}` : ''})
                  </span>
                </span>
                {showAdvanced ? (
                  <ChevronDown className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                )}
              </button>

              {showAdvanced ? (
                <div className="border-t border-[#E2E8F0] bg-[#FFFFFF] rounded-b-xl p-4 grid gap-4 sm:grid-cols-2">
                  <Input
                    type="number"
                    min={1}
                    max={MAX_TOP_K}
                    step={1}
                    label="Maximum Search Results (topK)"
                    helpTopicId="topK"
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
                    helpTopicId="minScore"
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
                className="flex items-center gap-2.5 rounded-xl border border-[#BFDBFE] bg-[#DBEAFE]/65 px-3.5 py-2.5 text-xs text-[#1E40AF]"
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

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-[#64748B]">
                Ranks stored passages by cosine similarity (not calibrated confidence).
              </span>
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
          <div className="grid gap-2.5 sm:grid-cols-3 text-xs">
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] text-[#64748B]">Matching Segments</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-[#1E293B] tabular-nums">
                {result.totalResults}{' '}
                <span className="font-sans text-xs font-normal text-[#64748B]">
                  {result.totalResults === 1 ? 'segment' : 'segments'}
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="text-[11px] text-[#64748B]">Embedding Model</div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-[#334155] truncate">
                {result.model} ({result.dimensions}d)
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col justify-center">
              <div className="inline-flex items-center gap-1.5 text-[11px] text-[#64748B]">
                <span>Cosine Similarity Scale</span>
                <InfoHelp topicId="similarityScore" ariaLabel="About cosine similarity scores" />
              </div>
              <div className="mt-0.5 text-xs font-medium text-[#1E293B]">
                -1.0 to 1.0 (uncalibrated)
              </div>
            </div>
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
                const barWidth = Math.max(4, Math.min(100, Math.round(Math.max(0, item.score) * 100)));

                return (
                  <Card key={item.chunkId} variant="elevated">
                    <CardContent className="p-4 space-y-3">
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="rounded-md bg-[#EDE9FE] border border-[#DDD6FE] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#5145CD]">
                              Rank #{idx + 1}
                            </span>
                            <span className="font-semibold text-[#1E293B] break-all">
                              {item.filename}
                            </span>
                            <span className="font-mono text-[11px] text-[#64748B]">
                              Segment #{item.chunkIndex}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#64748B] font-mono">
                            Offsets {item.startIndex}–{item.endIndex} ({item.characterCount} chars)
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center gap-2">
                            <div
                              aria-hidden="true"
                              className="hidden sm:block h-1.5 w-16 overflow-hidden rounded-full bg-[#F0F2F8]"
                            >
                              <div
                                className="h-full rounded-full bg-[#635BDB]"
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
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
                          </div>
                          <CopyButton value={item.text} label="Copy Text" />
                        </div>
                      </div>

                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs text-[#1E293B] whitespace-pre-wrap break-words leading-relaxed">
                        {item.text}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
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
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#635BDB] hover:text-[#5145CD] cursor-pointer"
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
