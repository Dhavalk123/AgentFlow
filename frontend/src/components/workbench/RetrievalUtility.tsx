import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Info, Search, Settings2 } from 'lucide-react';
import { isApiError } from '../../api';
import { useRetrievalSearch } from '../../hooks/useWorkbench';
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
  validateRetrievalPlaygroundInput,
} from '../../lib/workbenchUtils';
import type { RetrievalSearchResponse } from '../../types/api';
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

export function RetrievalUtility({
  incomingText,
}: {
  incomingText: { id: number; text: string } | null;
}) {
  const mutation = useRetrievalSearch();
  const abortRef = useRef<AbortController | null>(null);

  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [chunkSizeInput, setChunkSizeInput] = useState('120');
  const [overlapInput, setOverlapInput] = useState('0');
  const [topKInput, setTopKInput] = useState(String(DEFAULT_RETRIEVAL_TOP_K));
  const [minScoreInput, setMinScoreInput] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [stoppedByClient, setStoppedByClient] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    durationMs: number;
    response: RetrievalSearchResponse;
  } | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!incomingText) return;
    setText(incomingText.text);
    setChunkSizeInput(String(DEFAULT_CHUNK_SIZE));
    setOverlapInput(String(DEFAULT_CHUNK_OVERLAP));
    setErrors({});
  }, [incomingText]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (mutation.isPending) return;

    const check = validateRetrievalPlaygroundInput({
      text,
      query,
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
    const started = performance.now();

    try {
      const response = await mutation.mutateAsync({
        payload: {
          text: check.trimmedText,
          query: check.trimmedQuery,
          ...(check.chunkSize !== undefined ? { chunkSize: check.chunkSize } : {}),
          ...(check.overlap !== undefined ? { overlap: check.overlap } : {}),
          ...(check.topK !== undefined ? { topK: check.topK } : {}),
          ...(check.minScore !== undefined ? { minScore: check.minScore } : {}),
        },
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setSnapshot({
          durationMs: Math.round(performance.now() - started),
          response,
        });
      }
    } catch (err) {
      if (isApiError(err) && err.isAborted) return;
    }
  };

  return (
    <WorkbenchSplitWorkspace
      input={
        <Card variant="elevated">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <span>Smart Information Search (Stateless Retrieval)</span>
                <InfoHelp topicId="workbenchRetrieval" />
              </CardTitle>
              <CardDescription>
                Splits supplied text into chunks, embeds them alongside your query, and ranks the most
                similar segments without saving anything in PostgreSQL.
              </CardDescription>
            </div>
            <WorkbenchExampleButton
              label="Insert Multi-Topic Sample"
              disabled={mutation.isPending}
              onClick={() => {
                setText(
                  'Solar panels convert sunlight directly into clean electricity for residential rooftops. Sourdough bakers ferment flour and water dough using natural wild yeast starters. Relational PostgreSQL databases organize normalized data across indexed SQL tables.',
                );
                setQuery('How do solar panels produce electricity?');
                setChunkSizeInput('85');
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
                label="Search Query"
                helpTopicId="semanticSearch"
                value={query}
                disabled={mutation.isPending}
                error={errors.query}
                placeholder="e.g. How do solar panels produce electricity?"
                hint={`Max ${MAX_PROMPT_LENGTH.toLocaleString()} characters`}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (errors.query) setErrors((p) => ({ ...p, query: undefined }));
                }}
              />

              <Textarea
                label="Candidate Information Text"
                rows={5}
                value={text}
                disabled={mutation.isPending}
                error={errors.text}
                placeholder="Paste source paragraphs or candidate sentences to search across…"
                hint={`Backend bounds standalone retrieval to max ${MAX_RETRIEVAL_CHUNKS} chunks per request.`}
                onChange={(e) => {
                  setText(e.target.value);
                  if (errors.text) setErrors((p) => ({ ...p, text: undefined }));
                }}
              />

              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
                <button
                  type="button"
                  aria-expanded={showAdvanced}
                  onClick={() => setShowAdvanced((p) => !p)}
                  className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-[#334155] hover:text-[#1E293B] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Settings2 className="h-3.5 w-3.5 text-[#635BDB]" />
                    <span>Chunking &amp; Relevance Filtering Settings</span>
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
                      label="Matching Results (topK)"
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
                      label="Min Relevance (-1..1)"
                      helpTopicId="minScore"
                      placeholder="None"
                      value={minScoreInput}
                      error={errors.minScore}
                      onChange={(e) => setMinScoreInput(e.target.value)}
                    />
                    <Input
                      type="number"
                      min={1}
                      max={MAX_CHUNK_SIZE}
                      step={1}
                      label="Segment Size (chunkSize)"
                      helpTopicId="chunkSize"
                      value={chunkSizeInput}
                      error={errors.chunkSize}
                      onChange={(e) => setChunkSizeInput(e.target.value)}
                    />
                    <Input
                      type="number"
                      min={0}
                      max={getValidMaxOverlap(chunkSizeInput)}
                      step={1}
                      label="Segment Overlap"
                      helpTopicId="chunkOverlap"
                      value={overlapInput}
                      error={errors.overlap}
                      onChange={(e) => setOverlapInput(e.target.value)}
                    />
                  </div>
                ) : null}
              </div>

              <WorkbenchStatelessBanner message="Standalone retrieval embeds chunks temporarily in memory and never saves documents to a persistent Knowledge Base." />

              <WorkbenchStatusFeedback
                isPending={mutation.isPending}
                pendingLabel="Chunking text, computing embeddings, and ranking similarity…"
                error={mutation.error}
                resourceLabel="Smart retrieval search"
                trackedInHistory={false}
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
                  leftIcon={<Search className="h-3.5 w-3.5" />}
                >
                  {mutation.isPending ? 'Searching…' : 'Search Information'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      }
      output={
        snapshot ? (
          <WorkbenchResultCard
            title="Ranked Retrieval Results"
            subtitle={`Query: "${snapshot.response.query}"`}
            trackedInHistory={false}
          >
            <WorkbenchMetricsGrid
              durationMs={snapshot.durationMs}
              metrics={[
                { label: 'Embedding Model', value: snapshot.response.model },
                {
                  label: 'Vector Size',
                  value: `${snapshot.response.dimensions.toLocaleString()} dims`,
                },
                { label: 'Evaluated Chunks', value: String(snapshot.response.totalChunks) },
                { label: 'Matched Results', value: String(snapshot.response.results.length) },
              ]}
            />

            <div className="flex items-start gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11px] text-[#475569]">
              <Info className="h-3.5 w-3.5 text-[#635BDB] shrink-0 mt-0.5" />
              <span>
                Similarity score reflects cosine embedding proximity [-1, 1], not probability of
                factual correctness.
              </span>
            </div>

            {snapshot.response.results.length === 0 ? (
              <EmptyState
                icon={<Search className="h-5 w-5" />}
                title="No segments met your relevance threshold"
                description="Try lowering the minimum relevance score or adjusting segment size."
              />
            ) : (
              <div className="space-y-3">
                {snapshot.response.results.map((item, idx) => {
                  const scoreMeta = formatSimilarityScore(item.score);
                  const barWidth = Math.max(4, Math.min(100, Math.round(Math.max(0, item.score) * 100)));
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-3.5 space-y-2 text-xs shadow-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusIndicator status="accent" label={`Rank #${idx + 1}`} showDot={false} />
                          <span className="font-mono text-[11px] text-[#64748B]">
                            Chunk #{item.id} · Range [{item.startIndex}..{item.endIndex}) ·{' '}
                            {item.characterCount} chars
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div
                            aria-hidden="true"
                            className="hidden sm:block h-1.5 w-14 overflow-hidden rounded-full bg-[#F0F2F8]"
                          >
                            <div
                              className="h-full rounded-full bg-[#635BDB]"
                              style={{ width: `${barWidth}%` }}
                            />
                          </div>
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${scoreMeta.toneClassName}`}
                          >
                            {scoreMeta.numericLabel} ({scoreMeta.descriptor})
                          </span>
                          <CopyButton value={item.text} label="Copy" />
                        </div>
                      </div>
                      <p className="text-sm text-[#334155] leading-relaxed">{item.text}</p>
                    </div>
                  );
                })}
              </div>
            )}

            <WorkbenchRawPayloadToggle data={snapshot.response} />
          </WorkbenchResultCard>
        ) : (
          <WorkbenchOutputPlaceholder
            title="Ranked Semantic Matches"
            description="Supply candidate text and a search query on the left to compute temporary embeddings and inspect cosine similarity rankings."
            hints={['Adjustable topK & minScore', 'Cosine similarity [-1, 1]', 'Stateless search']}
          />
        )
      }
    />
  );
}
