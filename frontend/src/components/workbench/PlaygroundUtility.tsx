import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Play, Settings2, Trash2 } from 'lucide-react';
import { isApiError } from '../../api';
import { useGenerateText } from '../../hooks/useWorkbench';
import {
  MAX_PROMPT_LENGTH,
  MAX_SYSTEM_INSTRUCTION_LENGTH,
  validatePlaygroundInput,
} from '../../lib/workbenchUtils';
import type { GenerateTextResponse } from '../../types/api';
import { SafeFormattedText } from '../agents/SafeFormattedText';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CopyButton,
  InfoHelp,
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

export interface PlaygroundTransferPayload {
  id: number;
  prompt: string;
  systemInstruction?: string;
}

export function PlaygroundUtility({
  incomingTransfer,
  onTransferToSummarize,
  onTransferToExtract,
}: {
  incomingTransfer: PlaygroundTransferPayload | null;
  onTransferToSummarize?: (text: string) => void;
  onTransferToExtract?: (text: string) => void;
}) {
  const mutation = useGenerateText();
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const [prompt, setPrompt] = useState('');
  const [systemInstruction, setSystemInstruction] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [validationErrors, setValidationErrors] = useState<{
    prompt?: string;
    systemInstruction?: string;
  }>({});
  const [stoppedByClient, setStoppedByClient] = useState(false);
  const [latestSnapshot, setLatestSnapshot] = useState<{
    prompt: string;
    durationMs: number;
    response: GenerateTextResponse;
  } | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!incomingTransfer) return;
    setPrompt(incomingTransfer.prompt);
    setSystemInstruction(incomingTransfer.systemInstruction ?? '');
    if (incomingTransfer.systemInstruction) {
      setShowAdvanced(true);
    }
    setValidationErrors({});
  }, [incomingTransfer]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (mutation.isPending) return;

    const check = validatePlaygroundInput({ prompt, systemInstruction });
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }
    setValidationErrors({});
    setStoppedByClient(false);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    const started = performance.now();

    try {
      const response = await mutation.mutateAsync({
        payload: {
          prompt: check.trimmedPrompt,
          ...(check.trimmedSystemInstruction
            ? { systemInstruction: check.trimmedSystemInstruction }
            : {}),
        },
        signal: controller.signal,
      });

      if (!controller.signal.aborted && seqRef.current === seq) {
        setLatestSnapshot({
          prompt: check.trimmedPrompt,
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
            <CardTitle className="flex items-center gap-2">
              <span>Generate AI Response</span>
              <InfoHelp topicId="workbenchPlayground" />
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <WorkbenchExampleButton
                label="Insert Example Prompt"
                disabled={mutation.isPending}
                onClick={() => {
                  setPrompt('Explain how retrieval-augmented generation reduces AI hallucinations in three short bullet points.');
                  setSystemInstruction('Use clear, practical language for business software users.');
                  setValidationErrors({});
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={mutation.isPending || (!prompt && !systemInstruction)}
                onClick={() => {
                  setPrompt('');
                  setSystemInstruction('');
                  setValidationErrors({});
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
                label="User Prompt"
                helpTopicId="workbenchPlayground"
                rows={6}
                value={prompt}
                disabled={mutation.isPending}
                error={validationErrors.prompt}
                placeholder="Write a direct question or task for Gemini…"
                hint={`${prompt.trim().length.toLocaleString()} / ${MAX_PROMPT_LENGTH.toLocaleString()} characters`}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  if (validationErrors.prompt) {
                    setValidationErrors((prev) => ({ ...prev, prompt: undefined }));
                  }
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
                    <Settings2 className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                    <span>Advanced Instructions &amp; Server Configuration</span>
                  </span>
                  <span className="text-[11px] text-[#64748B]">{showAdvanced ? 'Hide' : 'Show'}</span>
                </button>

                {showAdvanced ? (
                  <div className="border-t border-[#E2E8F0] p-4 space-y-3">
                    <Textarea
                      label="System Instruction (Optional)"
                      helpTopicId="agentInstructions"
                      rows={3}
                      value={systemInstruction}
                      disabled={mutation.isPending}
                      error={validationErrors.systemInstruction}
                      placeholder="Guide model tone, audience, or formatting rules…"
                      hint={`${systemInstruction.trim().length.toLocaleString()} / ${MAX_SYSTEM_INSTRUCTION_LENGTH.toLocaleString()} characters`}
                      onChange={(e) => {
                        setSystemInstruction(e.target.value);
                        if (validationErrors.systemInstruction) {
                          setValidationErrors((prev) => ({ ...prev, systemInstruction: undefined }));
                        }
                      }}
                    />
                    <WorkbenchStatelessBanner message="Model selection, temperature, output token caps, and 30s upstream timeout retries are managed on the backend server." />
                  </div>
                ) : null}
              </div>

              <WorkbenchStatusFeedback
                isPending={mutation.isPending}
                pendingLabel="Generating synchronous response from Gemini…"
                error={mutation.error}
                resourceLabel="AI Playground generation"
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
                  {mutation.isPending ? 'Generating…' : 'Generate Response'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      }
      output={
        latestSnapshot ? (
          <WorkbenchResultCard
            title="Generated AI Response"
            subtitle={`Submitted prompt (${latestSnapshot.prompt.length.toLocaleString()} chars)`}
            trackedInHistory
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton value={latestSnapshot.response.text} label="Copy Response" />
                {onTransferToSummarize ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onTransferToSummarize(latestSnapshot.response.text)}
                  >
                    Summarize
                  </Button>
                ) : null}
                {onTransferToExtract ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onTransferToExtract(latestSnapshot.response.text)}
                  >
                    Extract Info
                  </Button>
                ) : null}
              </div>
            }
          >
            <WorkbenchMetricsGrid
              durationMs={latestSnapshot.durationMs}
              metrics={[
                { label: 'AI Model', value: latestSnapshot.response.model },
                {
                  label: 'Response Characters',
                  value: latestSnapshot.response.text.length.toLocaleString(),
                },
              ]}
            />

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 leading-relaxed">
              <SafeFormattedText text={latestSnapshot.response.text} />
            </div>

            <WorkbenchRawPayloadToggle data={latestSnapshot.response} />
          </WorkbenchResultCard>
        ) : (
          <WorkbenchOutputPlaceholder
            title="AI Response Preview"
            description="Write a prompt on the left and click Generate Response. Completed responses can be copied or transferred directly into Summarization or Extraction."
            hints={['Formatted response', 'Transfer to Summarize', 'Raw JSON inspection']}
          />
        )
      }
    />
  );
}
