import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, RefreshCw, Sparkles } from 'lucide-react';
import { usePromptTemplates, useRenderPrompt } from '../../hooks/useWorkbench';
import type { PromptTemplateSchema, RenderPromptResponse } from '../../types/api';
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
  Select,
  Skeleton,
  Textarea,
} from '../ui';
import {
  WorkbenchOutputPlaceholder,
  WorkbenchRawPayloadToggle,
  WorkbenchResultCard,
  WorkbenchSplitWorkspace,
  WorkbenchStatelessBanner,
} from './WorkbenchShared';

export function PromptBuilderUtility({
  onSendToPlayground,
}: {
  onSendToPlayground: (prompt: string, systemInstruction?: string) => void;
}) {
  const templatesQuery = usePromptTemplates();
  const renderMutation = useRenderPrompt();

  const templates = templatesQuery.data?.templates ?? [];
  const [selectedId, setSelectedId] = useState('');
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [paramErrors, setParamErrors] = useState<Record<string, string>>({});
  const [rendered, setRendered] = useState<RenderPromptResponse | null>(null);

  const selectedTemplate: PromptTemplateSchema | undefined = templates.find(
    (t) => t.id === selectedId,
  );

  useEffect(() => {
    if (!selectedId && templates.length > 0) {
      setSelectedId(templates[0].id);
    }
  }, [selectedId, templates]);

  useEffect(() => {
    if (!selectedTemplate) return;
    const defaults: Record<string, string> = {};
    for (const p of selectedTemplate.parameters) {
      if (p.defaultValue !== null && p.defaultValue !== undefined) {
        defaults[p.name] = String(p.defaultValue);
      } else {
        defaults[p.name] = '';
      }
    }
    setParamValues(defaults);
    setParamErrors({});
  }, [selectedTemplate]);

  const fillExample = () => {
    if (!selectedTemplate) return;
    if (selectedTemplate.id === 'summarization') {
      setParamValues({
        text: 'AgentFlow modularizes LLM calls, prompt rendering, document chunking, vector search, RAG, agents, and workflows cleanly.',
        length: 'short',
        tone: 'concise',
        format: 'bullets',
      });
    } else if (selectedTemplate.id === 'extraction') {
      setParamValues({
        text: 'NovaTech earned ₹10 lakh in revenue and spent ₹7 lakh with 92% customer satisfaction.',
        fields: 'companyName, revenue, expenses, customerSatisfaction',
        fieldTypes: '{"companyName": "string", "revenue": "string"}',
        tone: 'concise',
      });
    } else {
      const next: Record<string, string> = { ...paramValues };
      for (const p of selectedTemplate.parameters) {
        if (!next[p.name]) {
          next[p.name] =
            p.type === 'enum' && p.allowedValues?.length
              ? p.allowedValues[0]
              : p.type === 'string[]'
                ? 'item_one, item_two'
                : 'Explain how vector similarity works in plain English.';
        }
      }
      setParamValues(next);
    }
    setParamErrors({});
  };

  const handleRender = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedTemplate || renderMutation.isPending) return;

    const errs: Record<string, string> = {};
    const builtParams: Record<string, unknown> = {};

    for (const p of selectedTemplate.parameters) {
      const raw = (paramValues[p.name] ?? '').trim();
      if (p.required && !raw) {
        errs[p.name] = `"${p.name}" is required for this template.`;
        continue;
      }
      if (!raw) continue;

      if (p.type === 'string[]') {
        const list = raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (list.length === 0) {
          errs[p.name] = `"${p.name}" must contain at least one comma-separated entry.`;
        } else {
          builtParams[p.name] = list;
        }
      } else if (p.type === 'object') {
        try {
          const parsed = JSON.parse(raw);
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            errs[p.name] = `"${p.name}" must be a JSON object.`;
          } else {
            builtParams[p.name] = parsed;
          }
        } catch {
          errs[p.name] = `"${p.name}" must be valid JSON.`;
        }
      } else {
        builtParams[p.name] = raw;
      }
    }

    if (Object.keys(errs).length > 0) {
      setParamErrors(errs);
      return;
    }

    setParamErrors({});
    try {
      const res = await renderMutation.mutateAsync({
        templateId: selectedTemplate.id,
        params: builtParams,
      });
      setRendered(res);
    } catch {
      // surfaced via renderMutation.error
    }
  };

  return (
    <WorkbenchSplitWorkspace
      input={
        <Card variant="elevated">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <span>Prepare AI Instructions</span>
                <InfoHelp topicId="workbenchPrompts" />
              </CardTitle>
              <CardDescription>
                Select a registered backend prompt template, supply parameters, and render instructions
                without invoking Gemini.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedTemplate ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={fillExample}
                  leftIcon={<Sparkles className="h-3.5 w-3.5 text-[#635BDB]" />}
                >
                  Fill Example Variables
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={templatesQuery.isFetching}
                onClick={() => {
                  void templatesQuery.refetch();
                }}
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Refresh Templates
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            {templatesQuery.isPending && templates.length === 0 ? (
              <div className="space-y-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-28 w-full" />
              </div>
            ) : null}

            {templatesQuery.isError && templates.length === 0 ? (
              <FriendlyErrorCard
                error={templatesQuery.error}
                resourceLabel="Prompt templates"
                onRetry={() => {
                  void templatesQuery.refetch();
                }}
              />
            ) : null}

            {templates.length > 0 ? (
              <form noValidate onSubmit={(e) => void handleRender(e)} className="space-y-4">
                <Select
                  label="Prompt Template"
                  helpTopicId="workbenchPrompts"
                  value={selectedId}
                  options={templates.map((t) => ({
                    value: t.id,
                    label: `${t.name} (${t.id})`,
                  }))}
                  hint={selectedTemplate?.description}
                  onChange={(e) => setSelectedId(e.target.value)}
                />

                {selectedTemplate ? (
                  <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                    <div className="text-xs font-semibold text-[#1E293B]">Template Variables</div>
                    {selectedTemplate.parameters.map((param) => {
                      const val = paramValues[param.name] ?? '';
                      const err = paramErrors[param.name];
                      const labelText = `${param.name}${param.required ? ' *' : ' (optional)'}`;

                      if (param.type === 'enum' && param.allowedValues) {
                        return (
                          <Select
                            key={param.name}
                            label={labelText}
                            placeholder={
                              param.defaultValue ? `Default (${param.defaultValue})` : 'Select value'
                            }
                            value={val}
                            error={err}
                            hint={param.description}
                            options={param.allowedValues.map((v) => ({ value: v, label: v }))}
                            onChange={(e) =>
                              setParamValues((prev) => ({ ...prev, [param.name]: e.target.value }))
                            }
                          />
                        );
                      }

                      if (param.type === 'string[]') {
                        return (
                          <Input
                            key={param.name}
                            label={`${labelText} (comma-separated)`}
                            value={val}
                            error={err}
                            placeholder="e.g. company, revenue, margin"
                            hint={param.description}
                            onChange={(e) =>
                              setParamValues((prev) => ({ ...prev, [param.name]: e.target.value }))
                            }
                          />
                        );
                      }

                      if (param.type === 'object') {
                        return (
                          <Textarea
                            key={param.name}
                            label={`${labelText} (JSON object)`}
                            monospace
                            rows={2}
                            value={val}
                            error={err}
                            placeholder='{"revenue": "string"}'
                            hint={param.description}
                            onChange={(e) =>
                              setParamValues((prev) => ({ ...prev, [param.name]: e.target.value }))
                            }
                          />
                        );
                      }

                      return (
                        <Textarea
                          key={param.name}
                          label={labelText}
                          rows={param.name === 'text' || param.name === 'prompt' ? 4 : 2}
                          value={val}
                          error={err}
                          hint={param.description}
                          onChange={(e) =>
                            setParamValues((prev) => ({ ...prev, [param.name]: e.target.value }))
                          }
                        />
                      );
                    })}
                  </div>
                ) : null}

                <WorkbenchStatelessBanner message="Rendering prepares exact prompt text locally on the server. It never calls Gemini and does not charge quota." />

                {renderMutation.isError ? (
                  <FriendlyErrorCard error={renderMutation.error} resourceLabel="Prompt rendering" />
                ) : null}

                <div className="flex justify-end">
                  <Button type="submit" variant="primary" loading={renderMutation.isPending}>
                    Render Prompt
                  </Button>
                </div>
              </form>
            ) : null}
          </CardContent>
        </Card>
      }
      output={
        rendered ? (
          <WorkbenchResultCard
            title="Rendered Instructions Preview"
            subtitle={`Template: ${rendered.templateId} (no AI model call occurred)`}
            trackedInHistory={false}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton
                  value={JSON.stringify(rendered, null, 2)}
                  label="Copy Complete JSON"
                />
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() =>
                    onSendToPlayground(rendered.prompt, rendered.systemInstruction ?? undefined)
                  }
                  rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                >
                  Send to AI Playground
                </Button>
              </div>
            }
          >
            {rendered.systemInstruction ? (
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#4338CA]">System Instructions</span>
                  <CopyButton value={rendered.systemInstruction} label="Copy System" />
                </div>
                <pre className="whitespace-pre-wrap font-mono text-xs text-[#334155] leading-relaxed">
                  {rendered.systemInstruction}
                </pre>
              </div>
            ) : null}

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#047857]">Rendered User Prompt</span>
                <CopyButton value={rendered.prompt} label="Copy Prompt" />
              </div>
              <pre className="whitespace-pre-wrap font-mono text-xs text-[#334155] leading-relaxed">
                {rendered.prompt}
              </pre>
            </div>

            <WorkbenchRawPayloadToggle data={rendered} />
          </WorkbenchResultCard>
        ) : (
          <WorkbenchOutputPlaceholder
            title="Rendered Instructions Preview"
            description="Choose a prompt template, fill in the variables, and click Render Prompt to preview the exact instructions before optionally sending to AI Playground."
            hints={['Zero LLM tokens used', 'Send to AI Playground', 'Copy JSON or prompt']}
          />
        )
      }
    />
  );
}
