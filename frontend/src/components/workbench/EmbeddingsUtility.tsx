import { useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronDown, ChevronRight, Download, Play } from 'lucide-react';
import { isApiError } from '../../api';
import { useGenerateEmbedding } from '../../hooks/useWorkbench';
import {
  computeEmbeddingStats,
  EMBEDDING_PURPOSE_OPTIONS,
  MAX_EMBEDDING_TEXT_LENGTH,
  validateEmbeddingInput,
} from '../../lib/workbenchUtils';
import type { EmbeddingPurpose, GenerateEmbeddingResponse } from '../../types/api';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  InfoHelp,
  Select,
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

export function EmbeddingsUtility() {
  const mutation = useGenerateEmbedding();
  const abortRef = useRef<AbortController | null>(null);

  const [text, setText] = useState('');
  const [purpose, setPurpose] = useState<EmbeddingPurpose>('document');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stoppedByClient, setStoppedByClient] = useState(false);
  const [showFullVector, setShowFullVector] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    durationMs: number;
    response: GenerateEmbeddingResponse;
  } | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (mutation.isPending) return;

    const check = validateEmbeddingInput(text);
    if (!check.valid) {
      setErrorMsg(check.error ?? 'Invalid embedding input.');
      return;
    }
    setErrorMsg(null);
    setStoppedByClient(false);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const started = performance.now();

    try {
      const response = await mutation.mutateAsync({
        payload: { text: check.trimmedText, purpose },
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setSnapshot({
          durationMs: Math.round(performance.now() - started),
          response,
        });
        setShowFullVector(false);
      }
    } catch (err) {
      if (isApiError(err) && err.isAborted) return;
    }
  };

  const vectorStats = useMemo(
    () => (snapshot ? computeEmbeddingStats(snapshot.response.embedding) : null),
    [snapshot],
  );

  const handleDownloadJson = () => {
    if (!snapshot) return;
    const blob = new Blob([JSON.stringify(snapshot.response, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'embedding-vector.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <WorkbenchSplitWorkspace
      input={
        <Card variant="elevated">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <span>Numerical Text Representation (Embeddings)</span>
                <InfoHelp topicId="workbenchEmbeddings" />
              </CardTitle>
              <CardDescription>
                An embedding converts text into a numerical representation so that related information
                can be compared mathematically.
              </CardDescription>
            </div>
            <WorkbenchExampleButton
              label="Insert Sample Text"
              disabled={mutation.isPending}
              onClick={() => {
                setText('AgentFlow orchestrates document retrieval, agents, and deterministic workflows.');
                setPurpose('document');
                setErrorMsg(null);
              }}
            />
          </CardHeader>

          <CardContent>
            <form noValidate onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <Textarea
                label="Text to Embed"
                helpTopicId="embeddings"
                rows={4}
                value={text}
                disabled={mutation.isPending}
                error={errorMsg ?? undefined}
                placeholder="Enter a document passage or search query…"
                hint={`${text.trim().length.toLocaleString()} / ${MAX_EMBEDDING_TEXT_LENGTH.toLocaleString()} characters`}
                onChange={(e) => {
                  setText(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
              />

              <div className="sm:max-w-xs">
                <Select
                  label="Embedding Purpose"
                  helpTopicId="embeddings"
                  value={purpose}
                  disabled={mutation.isPending}
                  options={EMBEDDING_PURPOSE_OPTIONS}
                  hint="Select 'document' for indexed text or 'query' for search queries."
                  onChange={(e) => setPurpose(e.target.value as EmbeddingPurpose)}
                />
              </div>

              <WorkbenchStatelessBanner message="POST /api/embeddings/generate embeds one text string per request using the backend's configured 3,072-dimension model and does not write to PostgreSQL." />

              <WorkbenchStatusFeedback
                isPending={mutation.isPending}
                pendingLabel="Generating embedding vector via Gemini…"
                error={mutation.error}
                resourceLabel="Text embedding generation"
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
                  leftIcon={<Play className="h-3.5 w-3.5" />}
                >
                  {mutation.isPending ? 'Generating…' : 'Generate Representation'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      }
      output={
        snapshot ? (
          <WorkbenchResultCard
            title="Generated Embedding Vector"
            subtitle="High-dimensional numerical representation (3,072 dims for Gemini default)"
            trackedInHistory={false}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton
                  value={JSON.stringify(snapshot.response.embedding)}
                  label="Copy Vector"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleDownloadJson}
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                >
                  Export JSON
                </Button>
              </div>
            }
          >
            <WorkbenchMetricsGrid
              durationMs={snapshot.durationMs}
              metrics={[
                { label: 'Embedding Model', value: snapshot.response.model },
                {
                  label: 'Representation Size',
                  value: `${snapshot.response.dimensions.toLocaleString()} dims`,
                },
                ...(vectorStats
                  ? [
                      { label: 'Min / Max (Derived)', value: `${vectorStats.min.toFixed(4)} / ${vectorStats.max.toFixed(4)}` },
                      { label: 'L2 Magnitude (Derived)', value: vectorStats.l2Norm.toFixed(4) },
                    ]
                  : []),
              ]}
            />

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#1E293B]">
                  <span>
                    {showFullVector
                      ? `Complete Vector (${snapshot.response.embedding.length.toLocaleString()} values)`
                      : `Numerical Preview (first 16 of ${snapshot.response.embedding.length.toLocaleString()} dimensions)`}
                  </span>
                  <InfoHelp topicId="vectorDimensions" />
                </span>
                <button
                  type="button"
                  onClick={() => setShowFullVector((p) => !p)}
                  aria-expanded={showFullVector}
                  className="inline-flex items-center gap-1 font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer"
                >
                  {showFullVector ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  <span>{showFullVector ? 'Show Preview Only' : 'Expand Full Vector'}</span>
                </button>
              </div>

              <pre className="overflow-x-auto max-h-64 font-mono text-[11px] text-[#334155] leading-relaxed">
                {showFullVector
                  ? JSON.stringify(snapshot.response.embedding, null, 2)
                  : `[${snapshot.response.embedding
                      .slice(0, 16)
                      .map((v) => v.toFixed(6))
                      .join(', ')}, …]`}
              </pre>

              <p className="text-[11px] text-[#64748B]">
                Note: Derived vector summary metrics reflect numerical coordinate distributions only;
                individual embedding coordinates do not map directly to isolated human concepts.
              </p>
            </div>

            <WorkbenchRawPayloadToggle data={{ model: snapshot.response.model, dimensions: snapshot.response.dimensions }} title="Response Metadata Summary" />
          </WorkbenchResultCard>
        ) : (
          <WorkbenchOutputPlaceholder
            title="Embedding Vector Preview"
            description="Enter text and pick document or query purpose on the left to inspect its embedding dimensionality, vector magnitude, and coordinate values."
            hints={['3,072 dimensions', 'Min/Max & L2 norm', 'Expand full vector']}
          />
        )
      }
    />
  );
}
