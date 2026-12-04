import { APICallError, RetryError, generateText } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { DEFAULT_GEMINI_MODEL, env } from '../config/env.js';

export const MAX_PROMPT_LENGTH = 10_000;
export const MAX_SYSTEM_INSTRUCTION_LENGTH = 4_000;

export type LLMErrorCode =
  | 'INVALID_INPUT'
  | 'MISSING_API_KEY'
  | 'RATE_LIMIT'
  | 'PROVIDER_AUTH_ERROR'
  | 'PROVIDER_ERROR';

/**
 * Framework-agnostic error raised by the LLM service so callers (HTTP routes,
 * workflow nodes, CLI scripts) can handle failures consistently.
 */
export class LLMServiceError extends Error {
  readonly statusCode: number;
  readonly code: LLMErrorCode;

  constructor(message: string, statusCode: number, code: LLMErrorCode) {
    super(message);
    this.name = 'LLMServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface LLMResponse {
  text: string;
  model: string;
}

function getRuntimeConfig(): { apiKey: string; modelName: string } {
  const apiKey = (
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? env.googleGenerativeAiApiKey
  ).trim();
  const modelName =
    (process.env.GEMINI_MODEL ?? env.geminiModel).trim() ||
    DEFAULT_GEMINI_MODEL;

  return { apiKey, modelName };
}

function validateInputs(
  prompt: string,
  systemInstruction?: string,
): { trimmedPrompt: string; trimmedSystem?: string } {
  if (typeof prompt !== 'string') {
    throw new LLMServiceError(
      'Prompt must be a non-empty string.',
      400,
      'INVALID_INPUT',
    );
  }

  const trimmedPrompt = prompt.trim();
  if (!trimmedPrompt) {
    throw new LLMServiceError(
      'Prompt cannot be empty.',
      400,
      'INVALID_INPUT',
    );
  }

  if (trimmedPrompt.length > MAX_PROMPT_LENGTH) {
    throw new LLMServiceError(
      `Prompt exceeds maximum length of ${MAX_PROMPT_LENGTH} characters.`,
      400,
      'INVALID_INPUT',
    );
  }

  if (systemInstruction === undefined) {
    return { trimmedPrompt };
  }

  if (typeof systemInstruction !== 'string') {
    throw new LLMServiceError(
      'System instruction must be a string.',
      400,
      'INVALID_INPUT',
    );
  }

  const trimmedSystem = systemInstruction.trim();
  if (trimmedSystem.length > MAX_SYSTEM_INSTRUCTION_LENGTH) {
    throw new LLMServiceError(
      `System instruction exceeds maximum length of ${MAX_SYSTEM_INSTRUCTION_LENGTH} characters.`,
      400,
      'INVALID_INPUT',
    );
  }

  return {
    trimmedPrompt,
    trimmedSystem: trimmedSystem.length > 0 ? trimmedSystem : undefined,
  };
}

function mapProviderError(error: unknown): LLMServiceError {
  if (error instanceof LLMServiceError) {
    return error;
  }

  // Unwrap RetryError so we inspect the underlying provider status code.
  const rootError = RetryError.isInstance(error) ? error.lastError : error;

  if (APICallError.isInstance(rootError)) {
    const status = rootError.statusCode;

    if (status === 429) {
      return new LLMServiceError(
        'AI provider rate limit exceeded. Please try again later.',
        429,
        'RATE_LIMIT',
      );
    }

    if (status === 401 || status === 403) {
      return new LLMServiceError(
        'AI provider authentication failed. Check server API key configuration.',
        502,
        'PROVIDER_AUTH_ERROR',
      );
    }

    if (status === 400 || status === 404) {
      return new LLMServiceError(
        'AI provider rejected the request. Check the configured model name or input.',
        502,
        'PROVIDER_ERROR',
      );
    }

    return new LLMServiceError(
      'AI provider returned an unexpected error.',
      502,
      'PROVIDER_ERROR',
    );
  }

  const message =
    rootError instanceof Error ? rootError.message.toLowerCase() : '';

  if (
    message.includes('rate limit') ||
    message.includes('quota') ||
    message.includes('resource_exhausted')
  ) {
    return new LLMServiceError(
      'AI provider rate limit exceeded. Please try again later.',
      429,
      'RATE_LIMIT',
    );
  }

  if (message.includes('api key') || message.includes('unauthorized')) {
    return new LLMServiceError(
      'AI provider authentication failed. Check server API key configuration.',
      502,
      'PROVIDER_AUTH_ERROR',
    );
  }

  return new LLMServiceError(
    'Failed to generate AI response.',
    502,
    'PROVIDER_ERROR',
  );
}

/**
 * Generates a text response from Google Gemini using the Vercel AI SDK.
 *
 * @param prompt User prompt text to send to the model.
 * @param systemInstruction Optional system instruction guiding model behavior.
 * @returns Generated text and the model identifier used.
 */
export async function generateAIResponse(
  prompt: string,
  systemInstruction?: string,
): Promise<LLMResponse> {
  const { trimmedPrompt, trimmedSystem } = validateInputs(
    prompt,
    systemInstruction,
  );
  const { apiKey, modelName } = getRuntimeConfig();

  if (!apiKey) {
    throw new LLMServiceError(
      'Google Generative AI API key is not configured.',
      500,
      'MISSING_API_KEY',
    );
  }

  const google = createGoogleGenerativeAI({ apiKey });

  try {
    const result = await generateText({
      model: google(modelName),
      prompt: trimmedPrompt,
      ...(trimmedSystem ? { system: trimmedSystem } : {}),
    });

    if (!result.text) {
      throw new LLMServiceError(
        'AI provider returned an empty response.',
        502,
        'PROVIDER_ERROR',
      );
    }

    return {
      text: result.text,
      model: modelName,
    };
  } catch (error) {
    const mapped = mapProviderError(error);
    // Log only the safe error code and status; never log raw errors or credentials.
    console.error(`[LLMService] ${mapped.code} (${mapped.statusCode})`);
    throw mapped;
  }
}
