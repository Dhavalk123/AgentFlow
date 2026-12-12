import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  ChevronDown,
  ChevronRight,
  HelpCircle,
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
  tokenizeAnswerWithCitations,
  validateSearchOrAskInput,
} from '../../lib/knowledgeBaseUtils';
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
      className={`rounded-lg border p-3.5 space-y-2.5 transition-colors ${
        highlighted
          ? 'border-[#818cf8] bg-[rgba(129,140,248,0.12)]'
          : 'border-[rgba(148,163,184,0.16)] bg-[#0f172a]'
      }`}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded border border-[rgba(129,140,248,0.35)] bg-[rgba(129,140,248,0.14)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#c7d2fe]">
              {source.reference}
            </span>
            <span className="font-semibold text-[#f8fafc] break-all">
              {source.filename}
            </span>
            <span className="font-mono text-[11px] text-[#94a3b8]">
              Segment #{source.chunkIndex}
            </span>
            {source.cited ? (
              <StatusIndicator status="completed" label="Cited" showDot={false} />
            ) : (
              <StatusIndicator status="neutral" label="Retrieved Only" showDot={false} />
            )}
          </div>
          <div className="text-[11px] text-[#64748b] font-mono">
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

      <div className="rounded border border-[rgba(148,163,184,0.12)] bg-[#0b1120] p-2.5 text-xs text-[#e2e8f0] whitespace-pre-wrap break-words leading-relaxed">
        {source.text}
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setShowMeta((prev) => !prev)}
          aria-expanded={showMeta}
          className="inline-flex items-center gap-1 text-[11px] text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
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

  const answerSegments = useMemo(
    () => tokenizeAnswerWithCitations(activeResponse?.answer ?? '', validReferenceSet),
    [activeResponse, validReferenceSet],
  );

  return (
    <div className="space-y-6">
      {documentCount === 0 ? (
        <div className="rounded-lg border border-[rgba(245,158,11,0.3)] bg-[rgba(245,158,11,0.08)] px-4 py-3 text-xs text-[#fde68a]">
          This knowledge base has 0 indexed documents. Add documents first so AgentFlow has
          passages to ground answers from.
        </div>
      ) : null}

      {/* Question Input Form */}
      <Card variant="elevated">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <MessageSquareText className="h-4 w-4 text-[#10b981]" aria-hidden="true" />
              <span>Ask Your Documents</span>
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
                  className="w-full h-9 flex items-center justify-between gap-2 rounded-md border border-[rgba(148,163,184,0.22)] bg-[#0f172a] px-3 text-xs font-medium text-[#cbd5e1] hover:border-[rgba(148,163,184,0.36)] hover:text-[#f8fafc] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Settings2 className="h-3.5 w-3.5 text-[#818cf8]" aria-hidden="true" />
                    <span>Retrieval Settings</span>
                    <span className="font-mono text-[11px] text-[#64748b]">
                      (topK: {topKInput || DEFAULT_TOP_K})
                    </span>
                  </span>
                  {showAdvanced ? (
                    <ChevronDown className="h-4 w-4 text-[#94a3b8]" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-[#94a3b8]" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {showAdvanced ? (
              <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0f172a] p-4 grid gap-4 sm:grid-cols-2">
                <Input
                  type="number"
                  min={1}
                  max={MAX_TOP_K}
                  step={1}
                  label="Maximum Retrieved Sources (topK)"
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
                className="flex items-start gap-3 rounded-lg border border-[rgba(56,189,248,0.28)] bg-[rgba(56,189,248,0.08)] p-3.5 text-xs text-[#bae6fd]"
              >
                <LoadingSpinner size="sm" label="Generating grounded answer" className="mt-0.5 shrink-0" />
                <div>
                  <div className="font-semibold text-[#e0f2fe]">
                    Searching knowledge base and generating answer…
                  </div>
                  <p className="text-[#bae6fd]/85 mt-0.5">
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
              <span className="text-[11px] text-[#64748b]">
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
          <span className="text-[#94a3b8]">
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
              className={`rounded-md border px-2.5 py-1 text-xs max-w-[240px] truncate cursor-pointer transition-colors ${
                activeEntry?.id === item.id
                  ? 'border-[#818cf8] bg-[rgba(129,140,248,0.16)] text-[#f8fafc]'
                  : 'border-[rgba(148,163,184,0.2)] bg-[#0f172a] text-[#94a3b8] hover:text-[#e2e8f0]'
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
        <div className="space-y-5">
          {/* Generated Answer Card */}
          <Card variant="elevated">
            <CardHeader>
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="flex items-center gap-2">
                    <BookOpenCheck className="h-4 w-4 text-[#10b981]" aria-hidden="true" />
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
                <div className="flex items-start gap-2.5 rounded-lg border border-[rgba(245,158,11,0.3)] bg-[rgba(245,158,11,0.08)] p-3.5 text-xs text-[#fde68a]">
                  <AlertCircle
                    className="h-4 w-4 text-[#f59e0b] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <div className="font-semibold text-[#fef3c7]">
                      Not enough matching document information found
                    </div>
                    <p className="leading-relaxed">{activeResponse.answer}</p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="rounded-lg border border-[rgba(148,163,184,0.16)] bg-[#0b1120] p-4 text-sm text-[#e2e8f0] whitespace-pre-wrap break-words leading-relaxed">
                    {answerSegments.map((segment, index) => {
                      if (segment.type === 'citation' && segment.reference) {
                        return (
                          <button
                            key={`${segment.reference}-${index}`}
                            type="button"
                            onClick={() => handleCitationClick(segment.reference!)}
                            className="mx-0.5 inline-flex items-center rounded border border-[rgba(129,140,248,0.4)] bg-[rgba(129,140,248,0.16)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#c7d2fe] hover:bg-[rgba(129,140,248,0.28)] cursor-pointer align-baseline"
                          >
                            {segment.content}
                          </button>
                        );
                      }
                      return <span key={index}>{segment.content}</span>;
                    })}
                  </div>

                  {activeResponse.sourceReferences.length === 0 ? (
                    <div className="flex items-center gap-2 rounded-md border border-[rgba(148,163,184,0.18)] bg-[#0f172a] px-3 py-2 text-xs text-[#94a3b8]">
                      <Info className="h-3.5 w-3.5 text-[#818cf8] shrink-0" aria-hidden="true" />
                      <span>
                        No explicit <code className="font-mono">[Source N]</code> citations were
                        referenced inside this answer. Review retrieved segments below to inspect
                        supporting text.
                      </span>
                    </div>
                  ) : null}

                  <p className="text-[11px] text-[#94a3b8] flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 text-[#64748b] shrink-0" aria-hidden="true" />
                    <span>
                      Citations show which retrieved passages the AI referenced. They do not
                      guarantee independent factual verification — inspect the source text below.
                    </span>
                  </p>
                </>
              )}

              {/* RAG Metrics */}
              <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 pt-1 text-xs">
                <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                  <div className="text-[11px] text-[#94a3b8]">Matching Segments</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                    {activeResponse.retrievedChunks}
                  </div>
                </div>
                <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                  <div className="text-[11px] text-[#94a3b8]">Used in Context</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                    {activeResponse.usedChunks}
                  </div>
                </div>
                <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                  <div className="text-[11px] text-[#94a3b8]">Cited in Answer</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                    {activeResponse.sourceReferences.length}
                  </div>
                </div>
                <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                  <div className="text-[11px] text-[#94a3b8]">Context Size</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                    {activeResponse.contextCharacterCount.toLocaleString()} chars
                  </div>
                </div>
                <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                  <div className="text-[11px] text-[#94a3b8]">AI Model</div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#e2e8f0] truncate">
                    {activeResponse.model ?? 'Not called'}
                  </div>
                </div>
                <div className="rounded-md border border-[rgba(148,163,184,0.14)] bg-[#0f172a] px-3 py-2">
                  <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                    <span>Round-Trip</span>
                    <Tooltip content="Measured in browser from request submission to complete response arrival.">
                      <button
                        type="button"
                        aria-label="About round-trip duration"
                        className="text-[#64748b] hover:text-[#cbd5e1] cursor-help"
                      >
                        <HelpCircle className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </Tooltip>
                  </div>
                  <div className="mt-0.5 font-mono font-semibold text-[#f8fafc]">
                    {formatDuration(activeEntry.durationMs)}
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowRawJson((prev) => !prev)}
                  aria-expanded={showRawJson}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#818cf8] hover:text-[#c7d2fe] cursor-pointer"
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
            <div className="space-y-4">
              {citedSources.length > 0 ? (
                <section aria-label="Cited sources" className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                      Sources Cited in Answer ({citedSources.length})
                    </h3>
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
                  <button
                    type="button"
                    aria-expanded={showUncited}
                    onClick={() => setShowUncited((prev) => !prev)}
                    className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#94a3b8] hover:text-[#f8fafc] cursor-pointer"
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
