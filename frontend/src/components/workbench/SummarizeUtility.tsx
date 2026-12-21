import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Play, Trash2 } from 'lucide-react';
import { isApiError } from '../../api';
import { useSummarizeText } from '../../hooks/useWorkbench';
import {
  MAX_SUMMARIZE_TEXT_LENGTH,
  SUMMARY_FORMAT_OPTIONS,
  SUMMARY_LENGTH_OPTIONS,
  TONE_SELECT_OPTIONS,
  validateSummarizeInput,
} from '../../lib/workbenchUtils';
import type {
  SummarizeResponse,
  SummaryFormat,
  SummaryLength,
  ToneOption,
} from '../../types/api';
import { SafeFormattedText } from '../agents/SafeFormattedText';
import {
  Button,
  Card,
  CardContent,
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

export function SummarizeUtility({
  incomingText,
  onTransferToExtract,
}: {
  incomingText: { id: number; text: string } | null;
  onTransferToExtract?: (text: string) => void;
}) {
  const mutation = useSummarizeText();
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const [text, setText] = useState('');
  const [length, setLength] = useState<SummaryLength>('medium');
  const [tone, setTone] = useState<ToneOption>('neutral');
  const [format, setFormat] = useState<SummaryFormat>('paragraph');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stoppedByClient, setStoppedByClient] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    durationMs: number;
    response: SummarizeResponse;
  } | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!incomingText) return;
    setText(incomingText.text);
    setErrorMsg(null);
  }, [incomingText]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (mutation.isPending) return;

    const check = validateSummarizeInput(text);
    if (!check.valid) {
      setErrorMsg(check.error ?? 'Invalid source text.');
      return;
    }
    setErrorMsg(null);
    setStoppedByClient(false);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    const started = performance.now();

    try {
      const response = await mutation.mutateAsync({
        payload: {
          text: check.trimmedText,
          length,
          tone,
          format,
        },
        signal: controller.signal,
      });

      if (!controller.signal.aborted && seqRef.current === seq) {
        setSnapshot({
          durationMs: Math.round(performance.now() - started),
          response,
        });
      }
    } catch (err) {
      if (isApiError(err) && err.isAborted) return;
    }
  };

  const derivedRatio =
    snapshot && snapshot.response.summaryWordCount > 0
      ? `${(snapshot.response.originalWordCount / snapshot.response.summaryWordCount).toFixed(2)}x`
      : null;

  const summaryBarPct =
    snapshot && snapshot.response.originalWordCount > 0
      ? Math.max(
          4,
          Math.min(
            100,
            Math.round(
              (snapshot.response.summaryWordCount / snapshot.response.originalWordCount) * 100,
            ),
          ),
        )
      : 0;

  return (
    <WorkbenchSplitWorkspace
      input={
        <Card variant="elevated">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span>Summarize Text</span>
              <InfoHelp topicId="workbenchSummarize" />
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <WorkbenchExampleButton
                label="Insert Sample Report"
                disabled={mutation.isPending}
                onClick={() => {
                  setText(
                    'NovaTech closed Q4 with ₹10 lakh in revenue and ₹7 lakh in operating expenses, delivering a ₹3 lakh net profit (30% margin). Customer satisfaction improved to 92% following self-service onboarding updates, although average delivery lead times increased late in the quarter due to carrier congestion.',
                  );
                  setErrorMsg(null);
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={mutation.isPending || !text}
                onClick={() => {
                  setText('');
                  setErrorMsg(null);
                }}
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
              >
                Clear
              </Button>
            </div>
          </CardHeader>

          <CardContent>
            <form noValidate onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <Textarea
                label="Source Text"
                helpTopicId="workbenchSummarize"
                rows={6}
                value={text}
                disabled={mutation.isPending}
                error={errorMsg ?? undefined}
                placeholder="Paste an article, meeting notes, or document text to summarize…"
                hint={`${text.trim().length.toLocaleString()} / ${MAX_SUMMARIZE_TEXT_LENGTH.toLocaleString()} characters`}
                onChange={(e) => {
                  setText(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
              />

              <div className="grid gap-3 sm:grid-cols-3">
                <Select
                  label="Summary Length"
                  value={length}
                  disabled={mutation.isPending}
                  options={SUMMARY_LENGTH_OPTIONS}
                  onChange={(e) => setLength(e.target.value as SummaryLength)}
                />
                <Select
                  label="Writing Tone"
                  value={tone}
                  disabled={mutation.isPending}
                  options={TONE_SELECT_OPTIONS}
                  onChange={(e) => setTone(e.target.value as ToneOption)}
                />
                <Select
                  label="Output Format"
                  value={format}
                  disabled={mutation.isPending}
                  options={SUMMARY_FORMAT_OPTIONS}
                  onChange={(e) => setFormat(e.target.value as SummaryFormat)}
                />
              </div>

              <WorkbenchStatelessBanner message="Summary length, tone, and paragraph/bullet format map directly to POST /api/summarize." />

              <WorkbenchStatusFeedback
                isPending={mutation.isPending}
                pendingLabel="Summarizing text with Gemini…"
                error={mutation.error}
                resourceLabel="Text summarization"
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
                  {mutation.isPending ? 'Summarizing…' : 'Summarize Text'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      }
      output={
        snapshot ? (
          <WorkbenchResultCard
            title="Generated Summary"
            subtitle="Deterministic word-count telemetry alongside generated text"
            trackedInHistory
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton value={snapshot.response.summary} label="Copy Summary" />
                {onTransferToExtract ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onTransferToExtract(snapshot.response.summary)}
                  >
                    Extract Info from Summary
                  </Button>
                ) : null}
              </div>
            }
          >
            <WorkbenchMetricsGrid
              durationMs={snapshot.durationMs}
              metrics={[
                { label: 'AI Model', value: snapshot.response.model },
                {
                  label: 'Original Words',
                  value: String(snapshot.response.originalWordCount),
                },
                {
                  label: 'Summary Words',
                  value: String(snapshot.response.summaryWordCount),
                },
                {
                  label: 'Reduction %',
                  value: `${snapshot.response.reductionPercentage}%`,
                },
                ...(derivedRatio
                  ? [
                      {
                        label: 'Compression Ratio (Derived)',
                        value: derivedRatio,
                        hint: 'Calculated from actual word counts',
                      },
                    ]
                  : []),
              ]}
            />

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                <span>Word Count Comparison</span>
                <span className="font-mono text-[#334155]">
                  {snapshot.response.summaryWordCount} vs {snapshot.response.originalWordCount} words
                </span>
              </div>
              <div className="space-y-1.5">
                <div className="h-2 w-full rounded-full bg-[#E2E8F0]" aria-hidden="true" />
                <div className="h-2 w-full rounded-full bg-[#F0F2F8] overflow-hidden" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-[#059669]"
                    style={{ width: `${summaryBarPct}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 leading-relaxed">
              <SafeFormattedText text={snapshot.response.summary} />
            </div>

            <WorkbenchRawPayloadToggle data={snapshot.response} />
          </WorkbenchResultCard>
        ) : (
          <WorkbenchOutputPlaceholder
            title="Generated Summary Output"
            description="Paste text, choose length/tone/format, and click Summarize Text to compare original vs summary word counts and reduction percentage."
            hints={['Paragraph or bullets', 'Compression metrics', 'Transfer to Extraction']}
          />
        )
      }
    />
  );
}
