import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Braces, Download, Play, Plus, Trash2 } from 'lucide-react';
import { isApiError } from '../../api';
import { useExtractStructuredData } from '../../hooks/useWorkbench';
import {
  type ExtractFieldDraft,
  MAX_EXTRACT_FIELDS_COUNT,
  MAX_PROMPT_LENGTH,
  TONE_SELECT_OPTIONS,
  validateExtractionInput,
} from '../../lib/workbenchUtils';
import type {
  ExtractionFieldType,
  ExtractResponse,
  ToneOption,
} from '../../types/api';
import {
  Button,
  Card,
  CardContent,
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

const INITIAL_FIELDS: ExtractFieldDraft[] = [
  { id: 'f1', name: 'companyName', fieldType: 'string' },
  { id: 'f2', name: 'revenue', fieldType: 'string' },
  { id: 'f3', name: 'expenses', fieldType: 'string' },
  { id: 'f4', name: 'customerSatisfaction', fieldType: 'string' },
];

function detectRuntimeJsonType(val: unknown): string {
  if (val === null) return 'null';
  if (Array.isArray(val)) return 'array';
  return typeof val;
}

export function ExtractUtility({
  incomingText,
}: {
  incomingText: { id: number; text: string } | null;
}) {
  const mutation = useExtractStructuredData();
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const [text, setText] = useState('');
  const [fields, setFields] = useState<ExtractFieldDraft[]>(INITIAL_FIELDS);
  const [tone, setTone] = useState<ToneOption>('concise');
  const [schemaJsonMode, setSchemaJsonMode] = useState(false);
  const [schemaJsonDraft, setSchemaJsonDraft] = useState('');
  const [schemaJsonError, setSchemaJsonError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<{
    text?: string;
    fields?: string;
  }>({});
  const [stoppedByClient, setStoppedByClient] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    durationMs: number;
    response: ExtractResponse;
  } | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!incomingText) return;
    setText(incomingText.text);
    setValidationErrors((prev) => ({ ...prev, text: undefined }));
  }, [incomingText]);

  const toggleJsonSchemaEditor = () => {
    if (!schemaJsonMode) {
      const payload = {
        fields: fields.map((f) => f.name),
        fieldTypes: Object.fromEntries(fields.map((f) => [f.name, f.fieldType])),
      };
      setSchemaJsonDraft(JSON.stringify(payload, null, 2));
      setSchemaJsonError(null);
      setSchemaJsonMode(true);
    } else {
      setSchemaJsonMode(false);
    }
  };

  const handleApplySchemaJson = (raw: string) => {
    setSchemaJsonDraft(raw);
    try {
      const parsed = JSON.parse(raw) as {
        fields?: unknown;
        fieldTypes?: Record<string, unknown>;
      };
      if (!Array.isArray(parsed.fields)) {
        setSchemaJsonError('JSON must define a "fields" string array.');
        return;
      }
      const nextFields: ExtractFieldDraft[] = parsed.fields.map((name, i) => {
        const cleanName = String(name);
        const ft = parsed.fieldTypes?.[cleanName];
        const validType: ExtractionFieldType =
          ft === 'number' || ft === 'boolean' || ft === 'string' ? ft : 'string';
        return {
          id: `json-${Date.now()}-${i}`,
          name: cleanName,
          fieldType: validType,
        };
      });
      setFields(nextFields);
      setSchemaJsonError(null);
      setValidationErrors((prev) => ({ ...prev, fields: undefined }));
    } catch {
      setSchemaJsonError('Invalid JSON schema syntax.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (mutation.isPending || schemaJsonError) return;

    const check = validateExtractionInput({ text, fields });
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
          text: check.trimmedText,
          fields: check.normalizedFields,
          fieldTypes: check.fieldTypes,
          tone,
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

  const handleDownloadJson = () => {
    if (!snapshot) return;
    const blob = new Blob([JSON.stringify(snapshot.response.data, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'extracted-data.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <WorkbenchSplitWorkspace
      input={
        <Card variant="elevated">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span>Extract Information</span>
              <InfoHelp topicId="workbenchExtract" />
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <WorkbenchExampleButton
                label="Insert NovaTech Example"
                disabled={mutation.isPending}
                onClick={() => {
                  setText(
                    'NovaTech earned ₹10 lakh in revenue and incurred ₹7 lakh in expenses. Customer satisfaction reached 92%.',
                  );
                  setFields([
                    { id: 'ex1', name: 'companyName', fieldType: 'string' },
                    { id: 'ex2', name: 'revenue', fieldType: 'string' },
                    { id: 'ex3', name: 'expenses', fieldType: 'string' },
                    { id: 'ex4', name: 'customerSatisfaction', fieldType: 'string' },
                  ]);
                  setSchemaJsonMode(false);
                  setValidationErrors({});
                }}
              />
            </div>
          </CardHeader>

          <CardContent>
            <form noValidate onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
              <Textarea
                label="Source Text"
                rows={4}
                value={text}
                disabled={mutation.isPending}
                error={validationErrors.text}
                placeholder="Paste text containing names, figures, dates, metrics, or status details…"
                hint={`${text.trim().length.toLocaleString()} / ${MAX_PROMPT_LENGTH.toLocaleString()} characters`}
                onChange={(e) => {
                  setText(e.target.value);
                  if (validationErrors.text) {
                    setValidationErrors((prev) => ({ ...prev, text: undefined }));
                  }
                }}
              />

              {/* Extraction Fields Schema */}
              <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
                    <span>
                      Requested Fields ({fields.length} / {MAX_EXTRACT_FIELDS_COUNT})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleJsonSchemaEditor}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer"
                    >
                      <Braces className="h-3 w-3" aria-hidden="true" />
                      <span>{schemaJsonMode ? 'Field Builder' : 'JSON Schema'}</span>
                    </button>
                    {!schemaJsonMode ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={mutation.isPending || fields.length >= MAX_EXTRACT_FIELDS_COUNT}
                        onClick={() =>
                          setFields((prev) => [
                            ...prev,
                            {
                              id: `f-${Date.now()}-${prev.length + 1}`,
                              name: '',
                              fieldType: 'string',
                            },
                          ])
                        }
                        leftIcon={<Plus className="h-3.5 w-3.5" />}
                      >
                        Add Field
                      </Button>
                    ) : null}
                  </div>
                </div>

                {schemaJsonMode ? (
                  <Textarea
                    label="Fields & FieldTypes JSON"
                    monospace
                    rows={7}
                    value={schemaJsonDraft}
                    error={schemaJsonError ?? undefined}
                    onChange={(e) => handleApplySchemaJson(e.target.value)}
                  />
                ) : (
                  <div className="space-y-2.5">
                    {fields.map((entry, idx) => (
                      <div
                        key={entry.id}
                        className="grid gap-2 sm:grid-cols-[1fr_140px_auto] items-end"
                      >
                        <Input
                          label={idx === 0 ? 'Field Name' : undefined}
                          aria-label={`Field ${idx + 1} name`}
                          monospace
                          placeholder="e.g. yearsExperience"
                          value={entry.name}
                          disabled={mutation.isPending}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFields((prev) =>
                              prev.map((f) => (f.id === entry.id ? { ...f, name: val } : f)),
                            );
                            if (validationErrors.fields) {
                              setValidationErrors((prev) => ({ ...prev, fields: undefined }));
                            }
                          }}
                        />
                        <Select
                          label={idx === 0 ? 'Expected Type' : undefined}
                          aria-label={`Field ${idx + 1} type`}
                          value={entry.fieldType}
                          disabled={mutation.isPending}
                          options={[
                            { value: 'string', label: 'string' },
                            { value: 'number', label: 'number' },
                            { value: 'boolean', label: 'boolean' },
                          ]}
                          onChange={(e) =>
                            setFields((prev) =>
                              prev.map((f) =>
                                f.id === entry.id
                                  ? { ...f, fieldType: e.target.value as ExtractionFieldType }
                                  : f,
                              ),
                            )
                          }
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove field ${entry.name || idx + 1}`}
                          disabled={mutation.isPending || fields.length <= 1}
                          onClick={() =>
                            setFields((prev) => prev.filter((f) => f.id !== entry.id))
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[#E11D48]" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                {validationErrors.fields ? (
                  <p role="alert" className="text-xs text-[#BE123C]">
                    {validationErrors.fields}
                  </p>
                ) : null}
              </div>

              <div className="sm:max-w-xs">
                <Select
                  label="Extraction Tone (Optional)"
                  value={tone}
                  disabled={mutation.isPending}
                  options={TONE_SELECT_OPTIONS}
                  onChange={(e) => setTone(e.target.value as ToneOption)}
                />
              </div>

              <WorkbenchStatelessBanner message="Backend extracts requested fields with optional native JSON types (string, number, boolean) and assigns null to missing values." />

              <WorkbenchStatusFeedback
                isPending={mutation.isPending}
                pendingLabel="Extracting structured JSON fields…"
                error={mutation.error}
                resourceLabel="Structured extraction"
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
                  {mutation.isPending ? 'Extracting…' : 'Extract Information'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      }
      output={
        snapshot ? (
          <WorkbenchResultCard
            title="Extracted Information"
            subtitle="Structured values preserving native JSON types returned by backend"
            trackedInHistory
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton
                  value={JSON.stringify(snapshot.response.data, null, 2)}
                  label="Copy JSON"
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
                { label: 'AI Model', value: snapshot.response.model },
                {
                  label: 'Extracted Fields',
                  value: `${snapshot.response.extractedFields} / ${snapshot.response.requestedFields.length}`,
                },
                {
                  label: 'Missing Fields',
                  value: String(snapshot.response.missingFields.length),
                },
              ]}
            />

            <div className="grid gap-3 sm:grid-cols-2">
              {Object.entries(snapshot.response.data).map(([key, value]) => {
                const runtimeType = detectRuntimeJsonType(value);
                const isMissing = value === null;
                return (
                  <div
                    key={key}
                    className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-3 space-y-1.5 shadow-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <code className="font-mono text-xs font-semibold text-[#4338CA]">
                        {key}
                      </code>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                          isMissing
                            ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                            : runtimeType === 'number'
                              ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                              : runtimeType === 'boolean'
                                ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                                : 'border-[#E2E8F0] bg-[#F0F2F8] text-[#475569]'
                        }`}
                      >
                        {runtimeType}
                      </span>
                    </div>
                    <div className="font-mono text-xs text-[#1E293B] break-words">
                      {isMissing ? (
                        <span className="italic text-[#64748B]">null (not found in text)</span>
                      ) : typeof value === 'object' ? (
                        JSON.stringify(value)
                      ) : (
                        String(value)
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {snapshot.response.missingFields.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                <span>Missing fields reported by backend:</span>
                {snapshot.response.missingFields.map((mf) => (
                  <StatusIndicator key={mf} status="warning" label={mf} showDot={false} />
                ))}
              </div>
            ) : null}

            <JsonViewer data={snapshot.response.data} title="Extracted JSON Object" />
            <WorkbenchRawPayloadToggle data={snapshot.response} />
          </WorkbenchResultCard>
        ) : (
          <WorkbenchOutputPlaceholder
            title="Structured Extraction Output"
            description="Define requested field names and optional native JSON types on the left, then click Extract Information to inspect extracted values and missing fields."
            hints={['string / number / boolean', 'Copy or Export JSON', 'Missing field checks']}
          />
        )
      }
    />
  );
}
