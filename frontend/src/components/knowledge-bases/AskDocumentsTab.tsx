import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  ChevronDown,
  ChevronRight,
  Info,
  MessageSquareText,
  Send,
  Settings2,
} from 'lucide-react';
import { isApiError } from '../../api';
import { useAskKnowledgeBase } from '../../hooks/useKnowledgeBases';
import { formatDuration } from '../../lib/executionUtils';
import {
  DEFAULT_TOP_K,
  formatSimilarityScore,
  MAX_KB_TEXT_QUERY_LENGTH,
  MAX_TOP_K,
  RAG_TONE_OPTIONS,
  splitSourcesByCitation,
  validateSearchOrAskInput,
} from '../../lib/knowledgeBaseUtils';
import { SafeFormattedText } from '../agents/SafeFormattedText';
import type {
  KnowledgeBaseAskResponse,
  KnowledgeBaseRagSourceSchema,
  ToneOption,
} from '../../types/api';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  InfoHelp,
  Input,
  JsonViewer,
  LoadingSpinner,
  Select,
  StatusIndicator,
  Textarea,
  Tooltip,
} from '../ui';

export interface AskDocumentsTabProps {
  kbId: string;
  documentCount: number;
}

interface SessionQaEntry {
  id: string;
  question: string;
  durationMs: number;
  response: KnowledgeBaseAskResponse;
}

interface SourceCardProps {
  source: KnowledgeBaseRagSourceSchema;
  highlighted: boolean;
  setRef?: (el: HTMLDivElement | null) => void;
}

function SourceEvidenceCard({ source, highlighted, setRef }: SourceCardProps) {
  const [showMeta, setShowMeta] = useState(false);
  const scoreMeta = formatSimilarityScore(source.score);

  return (
    <div
      ref={setRef}
      tabIndex={-1}
      className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
        highlighted
          ? 'border-[#635BDB] bg-[#EDE9FE]/55'
          : 'border-[#E2E8F0] bg-[#FFFFFF]'
      }`}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded border border-[#C7D2FE] bg-[#EDE9FE] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#5145CD]">
              {source.reference}
            </span>
            <span className="font-semibold text-[#1E293B] break-all">
              {source.filename}
            </span>
            <span className="font-mono text-[11px] text-[#64748B]">
              Segment #{source.chunkIndex}
            </span>
            {source.cited ? (
              <StatusIndicator status="completed" label="Cited" showDot={false} />
            ) : (
              <StatusIndicator status="neutral" label="Retrieved Only" showDot={false} />
            )}
          </div>
          <div className="text-[11px] text-[#64748B] font-mono">
            Doc: {source.documentId.slice(0, 8)}… · Chunk: {source.chunkId.slice(0, 8)}… ·
            Offsets {source.startIndex}–{source.endIndex}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[11px] ${scoreMeta.toneClassName}`}
          >
            {scoreMeta.numericLabel}
          </span>
          <CopyButton value={source.text} label="Copy" />
        </div>
      </div>

      <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-xs text-[#1E293B] whitespace-pre-wrap break-words leading-relaxed">
        {source.text}
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setShowMeta((prev) => !prev)}
          aria-expanded={showMeta}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#635BDB] hover:text-[#5145CD] cursor-pointer"
        >
          {showMeta ? (
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3 w-3" aria-hidden="true" />
          )}
          {showMeta ? 'Hide Source Metadata' : 'Inspect Source Metadata'}
        </button>
      </div>

      {showMeta ? (
        <JsonViewer
          data={{
            id: source.id,
            reference: source.reference,
            cited: source.cited,
            chunkId: source.chunkId,
            documentId: source.documentId,
            filename: source.filename,
            chunkIndex: source.chunkIndex,
            score: source.score,
            startIndex: source.startIndex,
            endIndex: source.endIndex,
            characterCount: source.characterCount,
            metadata: source.metadata,
          }}
          title={`${source.reference} Metadata`}
        />
      ) : null}
    </div>
  );
}

export function AskDocumentsTab({ kbId, documentCount }: AskDocumentsTabProps) {
  const askMutation = useAskKnowledgeBase(kbId);
  const abortRef = useRef<AbortController | null>(null);
  const sourceRefsMap = useRef<Map<string, HTMLDivElement>>(new Map());

  const [question, setQuestion] = useState('');
  const [tone, setTone] = useState<ToneOption>('neutral');
  const [topKInput, setTopKInput] = useState(String(DEFAULT_TOP_K));
  const [minScoreInput, setMinScoreInput] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [validationErrors, setValidationErrors] = useState<{
    text?: string;
    topK?: string;
    minScore?: string;
  }>({});

  const [history, setHistory] = useState<SessionQaEntry[]>([]);
  const [activeEntryId, setActiveEntryId] = useState<string | null>(null);
  const [highlightedReference, setHighlightedReference] = useState<string | null>(null);
  const [showUncited, setShowUncited] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setHistory([]);
    setActiveEntryId(null);
    setHighlightedReference(null);
    setShowUncited(false);
    setShowRawJson(false);
    setValidationErrors({});
    askMutation.reset();
    return () => {
      abortRef.current?.abort();
    };
  }, [kbId]);

  const activeEntry = useMemo(
    () =>
      history.find((item) => item.id === activeEntryId) ??
      history[0] ??
      null,
    [history, activeEntryId],
  );

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (askMutation.isPending) {
      return;
    }

    const check = validateSearchOrAskInput({
      text: question,
      textLabel: 'Question',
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

    const startedAt = performance.now();
    try {
      const response = await askMutation.mutateAsync({
        question: check.trimmedText,
        topK: check.topK,
        tone,
        ...(check.minScore !== undefined ? { minScore: check.minScore } : {}),
      });

      const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
      if (!controller.signal.aborted && response.knowledgeBaseId === kbId) {
        const entryId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const entry: SessionQaEntry = {
          id: entryId,
          question: check.trimmedText,
          durationMs,
          response,
        };
        setHistory((prev) => [entry, ...prev]);
        setActiveEntryId(entryId);
        setHighlightedReference(null);
        setShowUncited(false);
        setShowRawJson(false);
      }
    } catch (err) {
      if (isApiError(err) && err.isAborted) {
        return;
      }
    }
  };

  const handleCitationClick = (reference: string) => {
    setHighlightedReference(reference);
    const targetEl = sourceRefsMap.current.get(reference);
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      targetEl.focus({ preventScroll: true });
    }
  };

  const activeResponse =
    activeEntry && activeEntry.response.knowledgeBaseId === kbId
      ? activeEntry.response
      : null;

  const { citedSources, uncitedSources } = useMemo(
    () => splitSourcesByCitation(activeResponse?.sources ?? []),
    [activeResponse],
  );

  const validReferenceSet = useMemo(
    () => new Set((activeResponse?.sources ?? []).map((src) => src.reference)),
    [activeResponse],
  );

  return (
    <div className="space-y-6">
      {documentCount === 0 ? (
        <div className="rounded-xl border border-[#FED7AA] bg-[#FFEDD5]/75 px-4 py-3 text-xs text-[#9A3412]">
          This knowledge base has 0 indexed documents. Add documents first so AgentFlow has
          passages to ground answers from.
        </div>
      ) : null}

      {/* Question Input Form */}
      <Card variant="elevated">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#D1FAE5] text-[#059669]">
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>Ask Your Documents</span>
              <InfoHelp topicId="rag" />
            </CardTitle>
            <CardDescription>
              Ask a standalone question grounded strictly in stored documents from this knowledge
              base (Retrieval-Augmented Generation). Each question runs independently without
              multi-turn chat memory.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <Textarea
              label="Your Question"
              placeholder="e.g., How many annual paid leave days are provided and what is the carryover rule?"
              rows={3}
              value={question}
              disabled={askMutation.isPending}
              error={validationErrors.text}
              hint={`${question.trim().length.toLocaleString()} / ${MAX_KB_TEXT_QUERY_LENGTH.toLocaleString()} characters`}
              onChange={(e) => {
                setQuestion(e.target.value);
                if (validationErrors.text) {
                  setValidationErrors((prev) => ({ ...prev, text: undefined }));
                }
              }}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                label="Answer Tone"
                value={tone}
                disabled={askMutation.isPending}
                options={RAG_TONE_OPTIONS}
                hint="Guides the writing style of the generated answer."
                onChange={(e) => setTone(e.target.value as ToneOption)}
              />

              <div className="flex items-end">
                <button
                  type="button"
                  aria-expanded={showAdvanced}
                  onClick={() => setShowAdvanced((prev) => !prev)}
                  className="w-full h-9 flex items-center justify-between gap-2 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-xs font-medium text-[#334155] hover:border-[#94A3B8] hover:text-[#1E293B] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Settings2 className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                    <span>Retrieval Settings</span>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      (Max {topKInput || DEFAULT_TOP_K} sources)
                    </span>
                  </span>
                  {showAdvanced ? (
                    <ChevronDown className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {showAdvanced ? (
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 grid gap-4 sm:grid-cols-2">
                <Input
                  type="number"
                  min={1}
                  max={MAX_TOP_K}
                  step={1}
                  label="Maximum Retrieved Sources (topK)"
                  helpTopicId="topK"
                  value={topKInput}
                  disabled={askMutation.isPending}
                  error={validationErrors.topK}
                  hint={`Max document segments included in answer context (1–${MAX_TOP_K}, default ${DEFAULT_TOP_K}).`}
                  onChange={(e) => setTopKInput(e.target.value)}
                />

                <Input
                  type="number"
                  min={-1}
                  max={1}
                  step="0.05"
                  label="Minimum Relevance Score (minScore, optional)"
                  helpTopicId="minScore"
                  placeholder="Default (> 0.0)"
                  value={minScoreInput}
                  disabled={askMutation.isPending}
                  error={validationErrors.minScore}
                  hint="When empty, backend automatically filters to cosine similarity > 0.0."
                  onChange={(e) => setMinScoreInput(e.target.value)}
                />
              </div>
            ) : null}

            {askMutation.isPending ? (
              <div
                role="status"
                className="flex items-start gap-3 rounded-xl border border-[#BFDBFE] bg-[#DBEAFE]/65 p-3.5 text-xs text-[#1E40AF]"
              >
                <LoadingSpinner size="sm" label="Generating grounded answer" className="mt-0.5 shrink-0" />
                <div>
                  <div className="font-semibold text-[#1E3A8A]">
                    Searching knowledge base and generating answer…
                  </div>
                  <p className="text-[#1E40AF] mt-0.5">
                    Finding relevant text segments, checking context limits, and verifying citations.
                  </p>
                </div>
              </div>
            ) : null}

            {askMutation.isError && !(isApiError(askMutation.error) && askMutation.error.isAborted) ? (
              <FriendlyErrorCard
                error={askMutation.error}
                resourceLabel="Ask Your Documents"
              />
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[#64748B]">
                Supported settings reflect the backend API directly (topK, minScore, tone).
              </span>
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={askMutation.isPending}
                leftIcon={<Send className="h-4 w-4" />}
              >
                Ask Documents
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Session Q&A Selector (when multiple questions asked in current browser session) */}
      {history.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[#64748B]">
            Session questions (temporary, not persisted as chat):
          </span>
          {history.map((item, index) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveEntryId(item.id);
                setHighlightedReference(null);
              }}
              className={`rounded-lg border px-2.5 py-1 text-xs max-w-[240px] truncate cursor-pointer transition-colors ${
                activeEntry?.id === item.id
                  ? 'border-[#C7D2FE] bg-[#EDE9FE] text-[#5145CD] font-medium'
                  : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#64748B] hover:text-[#1E293B]'
              }`}
            >
              {index === 0 ? 'Latest: ' : ''}
              {item.question}
            </button>
          ))}
        </div>
      ) : null}

      {/* Answer & Citations Workspace */}
      {activeEntry && activeResponse ? (
        <div
          className={
            activeResponse.sources.length > 0
              ? 'grid gap-5 xl:grid-cols-12 items-start'
              : 'space-y-5'
          }
        >
          {/* Generated Answer Card */}
          <Card
            variant="elevated"
            className={activeResponse.sources.length > 0 ? 'xl:col-span-7' : undefined}
          >
            <CardHeader>
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="flex items-center gap-2">
                    <BookOpenCheck className="h-4 w-4 text-[#059669]" aria-hidden="true" />
                    <span>Answer</span>
                  </CardTitle>
                  {activeResponse.insufficientContext ? (
                    <StatusIndicator status="warning" label="Insufficient Context" />
                  ) : activeResponse.sourceReferences.length === 0 ? (
                    <StatusIndicator
                      status="neutral"
                      label="No Citations Referenced"
                      showDot={false}
                    />
                  ) : (
                    <StatusIndicator
                      status="completed"
                      label={`${activeResponse.sourceReferences.length} ${
                        activeResponse.sourceReferences.length === 1 ? 'Citation' : 'Citations'
                      }`}
                    />
                  )}
                </div>
                <CardDescription className="break-words">
                  Question: &ldquo;{activeEntry.question}&rdquo;
                </CardDescription>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <CopyButton value={activeResponse.answer} label="Copy Answer" />
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {activeResponse.insufficientContext ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#FED7AA] bg-[#FFEDD5]/75 p-3.5 text-xs text-[#9A3412]">
                  <AlertCircle
                    className="h-4 w-4 text-[#D97706] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold text-[#7C2D12]">
                      <span>Not enough matching document information found</span>
                      <InfoHelp topicId="insufficientContext" />
                    </div>
                    <p className="leading-relaxed">{activeResponse.answer}</p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 leading-relaxed">
                    <SafeFormattedText
                      text={activeResponse.answer}
                      validReferences={validReferenceSet}
                      onCitationClick={handleCitationClick}
                    />
                  </div>

                  {activeResponse.sourceReferences.length === 0 ? (
                    <div className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-[#475569]">
                      <Info className="h-3.5 w-3.5 text-[#635BDB] shrink-0" aria-hidden="true" />
                      <span>
                        No explicit <code className="font-mono">[Source N]</code> citations were
                        referenced inside this answer. Review retrieved segments below to inspect
                        supporting text.
                      </span>
                    </div>
                  ) : null}

                  <p className="text-[11px] text-[#64748B] flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
                    <span>
                      Citations show which retrieved passages the AI referenced. They do not
                      guarantee independent factual verification — inspect the source text.
                    </span>
                  </p>
                </>
              )}

              {/* RAG Metrics */}
              <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-3 pt-1 text-xs">
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                  <div className="text-[11px] text-[#64748B]">Matching Segments</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                    {activeResponse.retrievedChunks}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                  <div className="text-[11px] text-[#64748B]">Used in Context</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                    {activeResponse.usedChunks}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                  <div className="text-[11px] text-[#64748B]">Cited in Answer</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                    {activeResponse.sourceReferences.length}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                  <div className="text-[11px] text-[#64748B]">Context Size</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                    {activeResponse.contextCharacterCount.toLocaleString()} chars
                  </div>
                </div>
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                  <div className="text-[11px] text-[#64748B]">AI Model</div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#334155] truncate">
                    {activeResponse.model ?? 'Not called'}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                  <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                    <span>Round-Trip</span>
                    <Tooltip content="Measured in browser from request submission to complete response arrival.">
                      <span
                        tabIndex={0}
                        role="note"
                        aria-label="About round-trip duration"
                        className="text-[#64748B] hover:text-[#1E293B] cursor-help"
                      >
                        <Info className="h-3 w-3" aria-hidden="true" />
                      </span>
                    </Tooltip>
                  </div>
                  <div className="mt-0.5 font-mono font-semibold text-[#1E293B]">
                    {formatDuration(activeEntry.durationMs)}
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowRawJson((prev) => !prev)}
                  aria-expanded={showRawJson}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#635BDB] hover:text-[#5145CD] cursor-pointer"
                >
                  {showRawJson ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {showRawJson ? 'Hide Raw Response JSON' : 'Inspect Raw Response JSON'}
                </button>
              </div>

              {showRawJson ? (
                <JsonViewer data={activeResponse} title="GET/POST Ask Knowledge Base Response" />
              ) : null}
            </CardContent>
          </Card>

          {/* Cited Sources vs Retrieved-Only Sources */}
          {activeResponse.sources.length > 0 ? (
            <div className="xl:col-span-5 space-y-4">
              {citedSources.length > 0 ? (
                <section aria-label="Cited sources" className="space-y-3">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                      Sources Cited in Answer ({citedSources.length})
                    </h3>
                    <InfoHelp topicId="citedSources" />
                  </div>
                  <div className="space-y-2.5">
                    {citedSources.map((src) => (
                      <SourceEvidenceCard
                        key={src.chunkId}
                        source={src}
                        highlighted={highlightedReference === src.reference}
                        setRef={(el) => {
                          if (el) {
                            sourceRefsMap.current.set(src.reference, el);
                          } else {
                            sourceRefsMap.current.delete(src.reference);
                          }
                        }}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              {uncitedSources.length > 0 ? (
                <section aria-label="Retrieved uncited sources" className="space-y-2.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-expanded={showUncited}
                      onClick={() => setShowUncited((prev) => !prev)}
                      className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                    >
                      {showUncited ? (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        Retrieved Context Not Cited in Answer ({uncitedSources.length})
                      </span>
                    </button>
                    <InfoHelp topicId="retrievedSources" />
                  </div>

                  {showUncited ? (
                    <div className="space-y-2.5">
                      {uncitedSources.map((src) => (
                        <SourceEvidenceCard
                          key={src.chunkId}
                          source={src}
                          highlighted={highlightedReference === src.reference}
                          setRef={(el) => {
                            if (el) {
                              sourceRefsMap.current.set(src.reference, el);
                            } else {
                              sourceRefsMap.current.delete(src.reference);
                            }
                          }}
                        />
                      ))}
                    </div>
                  ) : null}
                </section>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
