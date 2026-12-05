export const SUMMARY_LENGTHS = ['short', 'medium', 'long'] as const;
export type SummaryLength = (typeof SUMMARY_LENGTHS)[number];

export const TONE_OPTIONS = [
  'neutral',
  'professional',
  'casual',
  'concise',
] as const;
export type ToneOption = (typeof TONE_OPTIONS)[number];

export const SUMMARY_FORMATS = ['paragraph', 'bullets'] as const;
export type SummaryOutputFormat = (typeof SUMMARY_FORMATS)[number];

export const EXTRACTION_FORMATS = ['json', 'markdown', 'bullets'] as const;
export type ExtractionOutputFormat = (typeof EXTRACTION_FORMATS)[number];

export const GENERAL_FORMATS = ['text', 'bullets', 'json'] as const;
export type GeneralOutputFormat = (typeof GENERAL_FORMATS)[number];

export type PromptTemplateId = 'summarization' | 'extraction' | 'general';

/**
 * Output shape returned by all prompt templates, directly compatible with
 * generateAIResponse(prompt, systemInstruction) in llm.service.ts.
 */
export interface RenderedPrompt {
  prompt: string;
  systemInstruction?: string;
}

export interface SummarizationParams {
  text: string;
  length?: SummaryLength;
  tone?: ToneOption;
  format?: SummaryOutputFormat;
}

export interface ExtractionParams {
  text: string;
  fields: string[];
  tone?: ToneOption;
  format?: ExtractionOutputFormat;
}

export interface GeneralParams {
  task: string;
  context?: string;
  tone?: ToneOption;
  format?: GeneralOutputFormat;
}

export interface PromptTemplateParamsMap {
  summarization: SummarizationParams;
  extraction: ExtractionParams;
  general: GeneralParams;
}

export interface TemplateParameterSpec {
  name: string;
  type: 'string' | 'string[]' | 'enum';
  required: boolean;
  description: string;
  allowedValues?: readonly string[];
  defaultValue?: string;
}

export interface PromptTemplateInfo {
  id: PromptTemplateId;
  name: string;
  description: string;
  parameters: readonly TemplateParameterSpec[];
}

export interface PromptTemplate<K extends PromptTemplateId = PromptTemplateId>
  extends PromptTemplateInfo {
  id: K;
  render: (params: PromptTemplateParamsMap[K]) => RenderedPrompt;
}

export type PromptTemplateRegistry = {
  [K in PromptTemplateId]: PromptTemplate<K>;
};

/**
 * Wraps user-supplied text in explicit XML-style tags and neutralizes any
 * matching closing tag inside the text so data stays separated from instructions.
 */
export function wrapSourceData(tagName: string, content: string): string {
  const safeContent = content.replaceAll(`</${tagName}>`, `&lt;/${tagName}&gt;`);
  return `<${tagName}>\n${safeContent}\n</${tagName}>`;
}

