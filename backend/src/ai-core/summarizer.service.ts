import {
  LLMServiceError,
  type LLMResponse,
  generateAIResponse,
} from './llm.service.js';
import { renderPrompt } from './prompt.service.js';
import type { SummarizationParams } from './prompts/types.js';

export interface SummarizeResult {
  summary: string;
  model: string;
  originalWordCount: number;
  summaryWordCount: number;
  reductionPercentage: number;
}

export interface SummarizerDependencies {
  generateAIResponse?: (
    prompt: string,
    systemInstruction?: string,
  ) => Promise<LLMResponse>;
}

/**
 * Counts whitespace-separated words deterministically.
 */
export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).length;
}

/**
 * Calculates word-count reduction percentage rounded to 2 decimal places,
 * clamped at 0 when a summary is longer than a very short input.
 */
export function calculateReductionPercentage(
  originalWordCount: number,
  summaryWordCount: number,
): number {
  if (originalWordCount <= 0) {
    return 0;
  }

  const rawReduction =
    ((originalWordCount - summaryWordCount) / originalWordCount) * 100;
  return Math.max(0, Number(rawReduction.toFixed(2)));
}

/**
 * Summarizes user-provided text by composing the summarization prompt template
 * and the core LLM service, then computes deterministic summary statistics.
 */
export async function summarizeText(
  params: SummarizationParams,
  deps: SummarizerDependencies = {},
): Promise<SummarizeResult> {
  // Reuses prompt validation, data wrapping, and LLM length checks.
  const rendered = renderPrompt('summarization', params);

  const generate = deps.generateAIResponse ?? generateAIResponse;
  const llmResponse = await generate(
    rendered.prompt,
    rendered.systemInstruction,
  );

  const summary = llmResponse.text.trim();
  if (!summary) {
    throw new LLMServiceError(
      'AI provider returned an empty summary.',
      502,
      'PROVIDER_ERROR',
    );
  }

  const originalWordCount = countWords(params.text);
  const summaryWordCount = countWords(summary);
  const reductionPercentage = calculateReductionPercentage(
    originalWordCount,
    summaryWordCount,
  );

  return {
    summary,
    model: llmResponse.model,
    originalWordCount,
    summaryWordCount,
    reductionPercentage,
  };
}

