import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Info, Play, Settings2 } from 'lucide-react';
import { isApiError } from '../../api';
import { useAskStandaloneRag } from '../../hooks/useWorkbench';
import {
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  formatSimilarityScore,
  getValidMaxOverlap,
  MAX_CHUNK_SIZE,
} from '../../lib/knowledgeBaseUtils';
import {
  DEFAULT_RETRIEVAL_TOP_K,
  MAX_PROMPT_LENGTH,
  MAX_RETRIEVAL_CHUNKS,
  splitStandaloneRagSources,
  TONE_SELECT_OPTIONS,
  validateRagPlaygroundInput,
} from '../../lib/workbenchUtils';
import type { RagAskResponse, RagChunkInput, ToneOption } from '../../types/api';
import { SafeFormattedText } from '../agents/SafeFormattedText';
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
  Select,
  StatusIndicator,
  Textarea,
} from '../ui';
import {
  WorkbenchExampleButton,
  WorkbenchMetricsGrid,
  WorkbenchOutputPlaceholder,
  WorkbenchRawPayloadToggle,
  WorkbenchResultCard,
  WorkbenchSplitWorkspace,
  WorkbenchStatelessBanner,
  WorkbenchStatusFeedback,
} from './WorkbenchShared';

export function RagPlaygroundUtility({
  incomingChunks,
}: {
  incomingChunks: { id: number; chunks: RagChunkInput[] } | null;
}) {
  const mutation = useAskStandaloneRag();
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const sourceCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const [question, setQuestion] = useState('');
  const [sourceMode, setSourceMode] = useState<'text' | 'chunks'>('text');
  const [text, setText] = useState('');
  const [chunksJson, setChunksJson] = useState('[\n  {\n    "id": 1,\n    "text": ""\n  }\n]');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [chunkSizeInput, setChunkSizeInput] = useState('200');
  const [overlapInput, setOverlapInput] = useState('0');
  const [topKInput, setTopKInput] = useState(String(DEFAULT_RETRIEVAL_TOP_K));
  const [minScoreInput, setMinScoreInput] = useState('');
  const [tone, setTone] = useState<ToneOption>('concise');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [stoppedByClient, setStoppedByClient] = useState(false);

  const [snapshot, setSnapshot] = useState<{
    durationMs: number;
    response: RagAskResponse;
  } | null>(null);
  const [highlightedRef, setHighlightedRef] = useState<string | null>(null);
  const [showUncited, setShowUncited] = useState(false);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!incomingChunks) return;
    setSourceMode('chunks');
    setChunksJson(JSON.stringify(incomingChunks.chunks, null, 2));
    setErrors({});
  }, [incomingChunks]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (mutation.isPending) return;

    const check = validateRagPlaygroundInput({
      question,
      sourceMode,
      text,
      chunksJson,
      chunkSizeInput,
      overlapInput,
      topKInput,
      minScoreInput,
    });
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setStoppedByClient(false);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    const started = performance.now();

    try {
      const response = await mutation.mutateAsync({
        payload: {
          question: check.trimmedQuestion,
          ...(sourceMode === 'text'
            ? {
                text: check.trimmedText,
                ...(check.chunkSize !== undefined ? { chunkSize: check.chunkSize } : {}),
                ...(check.overlap !== undefined ? { overlap: check.overlap } : {}),
              }
            : { chunks: check.parsedChunks }),
          ...(check.topK !== undefined ? { topK: check.topK } : {}),
          ...(check.minScore !== undefined ? { minScore: check.minScore } : {}),
          tone,
        },
        signal: controller.signal,
      });

      if (!controller.signal.aborted && seqRef.current === seq) {
        setSnapshot({
          durationMs: Math.round(performance.now() - started),
          response,
        });
        setHighlightedRef(null);
      }
    } catch (err) {
      if (isApiError(err) && err.isAborted) return;
    }
  };

  const validRefs = new Set(
    (snapshot?.response.sources ?? []).map((s) => s.reference).filter(Boolean),
  );
  const splitSources = snapshot
    ? splitStandaloneRagSources(snapshot.response.sources)
    : { citedSources: [], retrievedOnlySources: [] };

  const handleCitationClick = (ref: string) => {
    setHighlightedRef(ref);
    const el = sourceCardRefs.current.get(ref);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      el.focus({ preventScroll: true });
    }
  };

  return (
    <WorkbenchSplitWorkspace
      input={
        <Card variant="elevated">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <span>RAG Playground (Stateless Grounded Q&amp;A)</span>
                <InfoHelp topicId="workbenchRag" />
              </CardTitle>
              <CardDescription>
                1. Find relevant context segments → 2. Supply bounded context to Gemini → 3. Generate
                an answer with [Source N] citations.
              </CardDescription>
            </div>
            <WorkbenchExampleButton
              label="Insert Architecture Sample"
              disabled={mutation.isPending}
              onClick={() => {
                setSourceMode('text');
                setQuestion('What library does AgentFlow use for PDF text extraction and what powers the frontend?');
                setText(
                  'AgentFlow uses Python and FastAPI for backend routing, Neon PostgreSQL with pgvector for embeddings, and pypdf for PDF text extraction. The frontend workspace is built with React, Vite, Tailwind CSS, and TypeScript.',
                );
                setChunkSizeInput('120');
                setOverlapInput('0');
                setTopKInput('3');
                setMinScoreInput('0.2');
                setErrors({});
              }}
            />
          </CardHeader>

          <CardContent>
            <form noValidate onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <Input
                label="Question to Answer"
                helpTopicId="rag"
                value={question}
                disabled={mutation.isPending}
                error={errors.question}
                placeholder="Ask a specific question grounded strictly in the supplied text…"
                hint={`Max ${MAX_PROMPT_LENGTH.toLocaleString()} characters`}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  if (errors.question) setErrors((p) => ({ ...p, question: undefined }));
                }}
              />

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#334155]">Source Input Format</span>
                  <div className="flex items-center gap-1 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setSourceMode('text')}
                      className={`rounded-lg px-2.5 py-1 cursor-pointer transition-colors ${
                        sourceMode === 'text'
                          ? 'bg-[#635BDB] text-white font-semibold shadow-xs'
                          : 'text-[#475569] hover:text-[#1E293B]'
                      }`}
                    >
                      Raw Text
                    </button>
                    <button
                      type="button"
                      onClick={() => setSourceMode('chunks')}
                      className={`rounded-lg px-2.5 py-1 cursor-pointer transition-colors ${
                        sourceMode === 'chunks'
                          ? 'bg-[#635BDB] text-white font-semibold shadow-xs'
                          : 'text-[#475569] hover:text-[#1E293B]'
                      }`}
                    >
                      Pre-Chunked JSON
                    </button>
                  </div>
                </div>

                {sourceMode === 'text' ? (
                  <Textarea
                    label="Source Information Text"
                    rows={5}
                    value={text}
                    disabled={mutation.isPending}
                    error={errors.text}
                    placeholder="Supply facts, documentation, or excerpts without persisting to PostgreSQL…"
                    hint={`Max ${MAX_RETRIEVAL_CHUNKS} chunks produced automatically by backend.`}
                    onChange={(e) => {
                      setText(e.target.value);
                      if (errors.text) setErrors((p) => ({ ...p, text: undefined }));
                    }}
                  />
                ) : (
                  <Textarea
                    label="Pre-Chunked Segments JSON"
                    monospace
                    rows={6}
                    value={chunksJson}
                    disabled={mutation.isPending}
                    error={errors.chunks}
                    hint={`Array of { "id": 1, "text": "..." } objects (max ${MAX_RETRIEVAL_CHUNKS} chunks).`}
                    onChange={(e) => {
                      setChunksJson(e.target.value);
                      if (errors.chunks) setErrors((p) => ({ ...p, chunks: undefined }));
                    }}
                  />
                )}
              </div>

              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
                <button
                  type="button"
                  aria-expanded={showAdvanced}
                  onClick={() => setShowAdvanced((p) => !p)}
                  className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-[#334155] hover:text-[#1E293B] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Settings2 className="h-3.5 w-3.5 text-[#635BDB]" />
                    <span>Retrieval &amp; Generation Settings</span>
                  </span>
                  <span className="text-[11px] text-[#64748B]">{showAdvanced ? 'Hide' : 'Show'}</span>
                </button>

                {showAdvanced ? (
                  <div className="border-t border-[#E2E8F0] p-4 grid gap-3 sm:grid-cols-2">
                    <Input
                      type="number"
                      min={1}
                      max={MAX_RETRIEVAL_CHUNKS}
                      step={1}
                      label="Top K Results"
                      helpTopicId="topK"
                      value={topKInput}
                      error={errors.topK}
                      onChange={(e) => setTopKInput(e.target.value)}
                    />
                    <Input
                      type="number"
                      min={-1}
                      max={1}
                      step="0.05"
                      label="Min Score (-1..1)"
                      helpTopicId="minScore"
                      placeholder="None"
                      value={minScoreInput}
                      error={errors.minScore}
                      onChange={(e) => setMinScoreInput(e.target.value)}
                    />
                    <Select
                      label="Answer Tone"
                      value={tone}
                      options={TONE_SELECT_OPTIONS}
                      onChange={(e) => setTone(e.target.value as ToneOption)}
                    />
                    {sourceMode === 'text' ? (
                      <>
                        <Input
                          type="number"
                          min={1}
                          max={MAX_CHUNK_SIZE}
                          step={1}
                          label="Chunk Size"
                          helpTopicId="chunkSize"
                          placeholder={String(DEFAULT_CHUNK_SIZE)}
                          value={chunkSizeInput}
                          error={errors.chunkSize}
                          onChange={(e) => setChunkSizeInput(e.target.value)}
                        />
                        <Input
                          type="number"
                          min={0}
                          max={getValidMaxOverlap(chunkSizeInput)}
                          step={1}
                          label="Chunk Overlap"
                          helpTopicId="chunkOverlap"
                          placeholder={String(DEFAULT_CHUNK_OVERLAP)}
                          value={overlapInput}
                          error={errors.overlap}
                          onChange={(e) => setOverlapInput(e.target.value)}
                        />
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <WorkbenchStatelessBanner message="Stateless RAG evaluates supplied text/chunks per request without saving to Knowledge Bases. Answer outcomes are recorded in Activity History." />

              <WorkbenchStatusFeedback
                isPending={mutation.isPending}
                pendingLabel="Retrieving context segments and generating cited answer…"
                error={mutation.error}
                resourceLabel="Stateless RAG answer"
                trackedInHistory
                stoppedByClient={stoppedByClient}
                onStopWaiting={() => {
                  abortRef.current?.abort();
                  setStoppedByClient(true);
                }}
              />

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  loading={mutation.isPending}
                  leftIcon={<Play className="h-3.5 w-3.5" />}
                >
                  {mutation.isPending ? 'Answering…' : 'Answer Using Supplied Info'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      }
      output={
        snapshot ? (
          <WorkbenchResultCard
            title="Grounded Answer"
            subtitle="Answer grounded strictly in the retrieved segments"
            trackedInHistory
            actions={<CopyButton value={snapshot.response.answer} label="Copy Answer" />}
          >
            {snapshot.response.insufficientContext ? (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs text-[#92400E]"
              >
                <AlertTriangle className="h-4 w-4 text-[#D97706] shrink-0 mt-0.5" />
                <div>
                  <div className="flex items-center gap-1.5 font-semibold text-[#B45309]">
                    <span>Insufficient Matching Context</span>
                    <InfoHelp topicId="insufficientContext" />
                  </div>
                  <p className="mt-0.5">
                    No relevant segments met your criteria, so the backend returned without calling the
                    language model to invent an answer.
                  </p>
                </div>
              </div>
            ) : null}

            <WorkbenchMetricsGrid
              durationMs={snapshot.durationMs}
              metrics={[
                { label: 'AI Model', value: snapshot.response.model ?? 'None (skipped)' },
                { label: 'Retrieved Segments', value: String(snapshot.response.retrievedChunks) },
                { label: 'Used Segments', value: String(snapshot.response.usedChunks) },
                {
                  label: 'Context Size',
                  value: `${snapshot.response.contextCharacterCount.toLocaleString()} chars`,
                },
              ]}
            />

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 leading-relaxed">
              <SafeFormattedText
                text={snapshot.response.answer}
                validReferences={validRefs}
                onCitationClick={handleCitationClick}
              />
            </div>

            {splitSources.citedSources.length > 0 ? (
              <div className="space-y-2.5">
                <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                  <span>Sources Cited in Answer ({splitSources.citedSources.length})</span>
                  <InfoHelp topicId="citedSources" />
                </h4>
                <div className="space-y-2">
                  {splitSources.citedSources.map((src) => {
                    const scoreMeta = formatSimilarityScore(src.score);
                    return (
                      <div
                        key={src.reference}
                        tabIndex={-1}
                        ref={(el) => {
                          if (el) sourceCardRefs.current.set(src.reference, el);
                          else sourceCardRefs.current.delete(src.reference);
                        }}
                        className={`rounded-xl border p-3 space-y-1.5 text-xs transition-colors ${
                          highlightedRef === src.reference
                            ? 'border-[#635BDB] bg-[#EEF2FF] shadow-xs'
                            : 'border-[#E2E8F0] bg-[#FFFFFF]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded border border-[#C7D2FE] bg-[#EEF2FF] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#4338CA]">
                              {src.reference}
                            </span>
                            <StatusIndicator status="completed" label="Cited" showDot={false} />
                            <span className="font-mono text-[11px] text-[#64748B]">
                              Chunk #{src.id} · [{src.startIndex}..{src.endIndex})
                            </span>
                          </div>
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${scoreMeta.toneClassName}`}
                          >
                            {scoreMeta.numericLabel}
                          </span>
                        </div>
                        <p className="text-[#334155] leading-relaxed">{src.text}</p>
                        {src.metadata ? (
                          <JsonViewer data={src.metadata} title={`${src.reference} Metadata`} />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {splitSources.retrievedOnlySources.length > 0 ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowUncited((p) => !p)}
                  aria-expanded={showUncited}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                >
                  {showUncited ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  <span>Retrieved Segments (Not Cited) ({splitSources.retrievedOnlySources.length})</span>
                </button>
                {showUncited ? (
                  <div className="space-y-2">
                    {splitSources.retrievedOnlySources.map((src) => (
                      <div
                        key={src.reference}
                        className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] text-[#64748B]">
                            {src.reference} · Chunk #{src.id} · score {src.score.toFixed(3)}
                          </span>
                          <StatusIndicator status="neutral" label="Retrieved Only" showDot={false} />
                        </div>
                        <p className="text-[#334155]">{src.text}</p>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
              <Info className="h-3.5 w-3.5 text-[#64748B] shrink-0" />
              <span>
                Citations reflect supplied segments referenced by the model; always verify critical
                facts directly.
              </span>
            </div>

            <WorkbenchRawPayloadToggle data={snapshot.response} />
          </WorkbenchResultCard>
        ) : (
          <WorkbenchOutputPlaceholder
            title="Grounded RAG Answer"
            description="Enter a question alongside raw text or pre-chunked JSON on the left to retrieve top passages and inspect cited vs uncited evidence."
            hints={['Cited vs retrieved sources', 'Insufficient-context guard', 'Raw JSON payload']}
          />
        )
      }
    />
  );
}
