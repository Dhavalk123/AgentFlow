import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LLMServiceError,
  MAX_PROMPT_LENGTH,
} from '../src/ai-core/llm.service.js';
import { PromptServiceError } from '../src/ai-core/prompt.service.js';
import type { SummarizationParams } from '../src/ai-core/prompts/types.js';
import {
  calculateReductionPercentage,
  countWords,
  summarizeText,
} from '../src/ai-core/summarizer.service.js';

describe('summarizer.service', () => {
  it('calculates word counts and reduction percentage deterministically', () => {
    assert.equal(countWords(''), 0);
    assert.equal(countWords('   \n\t  '), 0);
    assert.equal(countWords('one two   three\nfour'), 4);

    assert.equal(calculateReductionPercentage(20, 5), 75);
    assert.equal(calculateReductionPercentage(8, 3), 62.5);
    assert.equal(calculateReductionPercentage(5, 5), 0);
    // Clamps at 0 if summary is longer than a very short input.
    assert.equal(calculateReductionPercentage(2, 6), 0);
    assert.equal(calculateReductionPercentage(0, 0), 0);
  });

  it('composes renderPrompt and injected LLM function and returns summary stats', async () => {
    let capturedPrompt = '';
    let capturedSystem: string | undefined;

    const inputText =
      'AgentFlow is a modular AI workflow automation platform designed for clarity and extensibility across backend modules.';
    // 16 words -> mock summary has 5 whitespace-separated tokens -> 68.75% reduction.
    const result = await summarizeText(
      {
        text: inputText,
        length: 'short',
        tone: 'concise',
        format: 'bullets',
      },
      {
        generateAIResponse: async (prompt, systemInstruction) => {
          capturedPrompt = prompt;
          capturedSystem = systemInstruction;
          return {
            text: '  - Modular AI workflow platform.  ',
            model: 'mock-gemini-model',
          };
        },
      },
    );

    assert.ok(capturedPrompt.includes('<source_data>'));
    assert.ok(capturedPrompt.includes(inputText));
    assert.ok(capturedSystem?.includes('Rely strictly on facts stated in <source_data>'));
    assert.ok(capturedSystem?.includes('never invent information'));
    assert.ok(capturedSystem?.includes('2 to 3 sentences'));
    assert.ok(capturedSystem?.includes('bullet points'));

    assert.deepEqual(result, {
      summary: '- Modular AI workflow platform.',
      model: 'mock-gemini-model',
      originalWordCount: 16,
      summaryWordCount: 5,
      reductionPercentage: 68.75,
    });
  });

  it('validates input via prompt.service before calling the LLM dependency', async () => {
    let llmCalled = false;
    const mockGenerate = async () => {
      llmCalled = true;
      return { text: 'Should not run', model: 'mock-model' };
    };

    await assert.rejects(
      () => summarizeText({ text: '   ' }, { generateAIResponse: mockGenerate }),
      (err: unknown) =>
        err instanceof PromptServiceError &&
        err.code === 'INVALID_PARAMETERS' &&
        err.statusCode === 400,
    );

    await assert.rejects(
      () =>
        summarizeText(
          { text: 'Valid input text', length: 'giant' } as unknown as SummarizationParams,
          { generateAIResponse: mockGenerate },
        ),
      (err: unknown) =>
        err instanceof PromptServiceError &&
        err.code === 'INVALID_PARAMETERS' &&
        err.statusCode === 400,
    );

    await assert.rejects(
      () =>
        summarizeText(
          { text: 'a'.repeat(MAX_PROMPT_LENGTH) },
          { generateAIResponse: mockGenerate },
        ),
      (err: unknown) =>
        err instanceof PromptServiceError &&
        err.code === 'PROMPT_TOO_LONG' &&
        err.statusCode === 400,
    );

    assert.equal(llmCalled, false);
  });

  it('propagates LLM provider errors and rejects empty LLM output', async () => {
    await assert.rejects(
      () =>
        summarizeText(
          { text: 'Some text to summarize.' },
          {
            generateAIResponse: async () => {
              throw new LLMServiceError(
                'AI provider rate limit exceeded.',
                429,
                'RATE_LIMIT',
              );
            },
          },
        ),
      (err: unknown) =>
        err instanceof LLMServiceError &&
        err.code === 'RATE_LIMIT' &&
        err.statusCode === 429,
    );

    await assert.rejects(
      () =>
        summarizeText(
          { text: 'Some text to summarize.' },
          {
            generateAIResponse: async () => ({
              text: '   ',
              model: 'mock-model',
            }),
          },
        ),
      (err: unknown) =>
        err instanceof LLMServiceError &&
        err.code === 'PROVIDER_ERROR' &&
        err.statusCode === 502,
    );
  });
});
