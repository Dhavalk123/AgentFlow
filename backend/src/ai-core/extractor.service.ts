import {
  type LLMResponse,
  generateAIResponse,
} from './llm.service.js';
import { PromptServiceError, renderPrompt } from './prompt.service.js';
import type { ToneOption } from './prompts/types.js';

export const MAX_FIELDS_COUNT = 25;
export const MAX_FIELD_NAME_LENGTH = 64;

const UNSAFE_FIELD_NAMES = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

const ALLOWED_PARAM_KEYS = new Set(['text', 'fields', 'tone']);
const SINGLE_MARKDOWN_JSON_BLOCK =
  /^```(?:json|JSON)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```$/;

export type ExtractedPrimitive = string | number | boolean | null;
export type ExtractedValue = ExtractedPrimitive | ExtractedPrimitive[];

export interface ExtractDataParams {
  text: string;
  fields: string[];
  tone?: ToneOption;
}

export interface ExtractResult {
  data: Record<string, ExtractedValue>;
  model: string;
  requestedFields: string[];
  extractedFields: number;
  missingFields: string[];
}

export interface ExtractorDependencies {
  generateAIResponse?: (
    prompt: string,
    systemInstruction?: string,
  ) => Promise<LLMResponse>;
}

export type ExtractorErrorCode = 'INVALID_AI_OUTPUT';

/**
 * Upstream output error raised when the AI model returns malformed JSON,
 * unexpected structure, or invalid extracted field types.
 */
export class ExtractorServiceError extends Error {
  readonly statusCode: number;
  readonly code: ExtractorErrorCode;

  constructor(
    message: string,
    statusCode = 502,
    code: ExtractorErrorCode = 'INVALID_AI_OUTPUT',
  ) {
    super(message);
    this.name = 'ExtractorServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPrimitiveValue(value: unknown): value is ExtractedPrimitive {
  if (value === null) {
    return true;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return true;
  }
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidExtractedValue(value: unknown): value is ExtractedValue {
  if (isPrimitiveValue(value)) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.every((item) => isPrimitiveValue(item));
  }
  return false;
}

function validateFieldNames(rawFields: unknown): string[] {
  if (!Array.isArray(rawFields) || rawFields.length === 0) {
    throw new PromptServiceError(
      'Parameter "fields" must be a non-empty array of field names.',
      400,
      'INVALID_PARAMETERS',
    );
  }

  if (rawFields.length > MAX_FIELDS_COUNT) {
    throw new PromptServiceError(
      `Parameter "fields" cannot contain more than ${MAX_FIELDS_COUNT} field names.`,
      400,
      'INVALID_PARAMETERS',
    );
  }

  const seen = new Set<string>();
  const normalizedFields: string[] = [];

  for (const item of rawFields) {
    if (typeof item !== 'string') {
      throw new PromptServiceError(
        'Every item in "fields" must be a non-empty string.',
        400,
        'INVALID_PARAMETERS',
      );
    }

    const trimmed = item.trim();
    if (!trimmed) {
      throw new PromptServiceError(
        'Field names cannot be empty.',
        400,
        'INVALID_PARAMETERS',
      );
    }

    if (trimmed.length > MAX_FIELD_NAME_LENGTH) {
      throw new PromptServiceError(
        `Field name "${trimmed.slice(0, 20)}..." exceeds maximum length of ${MAX_FIELD_NAME_LENGTH} characters.`,
        400,
        'INVALID_PARAMETERS',
      );
    }

    if (/[\x00-\x1F\x7F]/.test(trimmed)) {
      throw new PromptServiceError(
        `Field name "${trimmed}" contains invalid control characters.`,
        400,
        'INVALID_PARAMETERS',
      );
    }

    if (UNSAFE_FIELD_NAMES.has(trimmed)) {
      throw new PromptServiceError(
        `Unsafe field name "${trimmed}" is not allowed.`,
        400,
        'INVALID_PARAMETERS',
      );
    }

    if (seen.has(trimmed)) {
      throw new PromptServiceError(
        `Duplicate field name "${trimmed}" is not allowed.`,
        400,
        'INVALID_PARAMETERS',
      );
    }

    seen.add(trimmed);
    normalizedFields.push(trimmed);
  }

  return normalizedFields;
}

function validateExtractionInput(rawParams: unknown): ExtractDataParams {
  if (!isPlainObject(rawParams)) {
    throw new PromptServiceError(
      'Extraction parameters must be a JSON object.',
      400,
      'INVALID_PARAMETERS',
    );
  }

  const unknownKeys = Object.keys(rawParams).filter(
    (key) => !ALLOWED_PARAM_KEYS.has(key),
  );
  if (unknownKeys.length > 0) {
    throw new PromptServiceError(
      `Unsupported parameter(s): ${unknownKeys.join(', ')}.`,
      400,
      'INVALID_PARAMETERS',
    );
  }

  const normalizedFields = validateFieldNames(rawParams.fields);

  return {
    text: rawParams.text as string,
    fields: normalizedFields,
    ...(rawParams.tone !== undefined
      ? { tone: rawParams.tone as ToneOption }
      : {}),
  };
}

/**
 * Safely parses plain JSON or a single complete Markdown JSON code block
 * into a plain object, rejecting surrounding prose, multiple code blocks,
 * non-object JSON values, and malformed syntax.
 */
export function parseExtractionJson(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new ExtractorServiceError('AI provider returned an empty response.');
  }

  let jsonCandidate = trimmed;
  const codeBlockMatch = SINGLE_MARKDOWN_JSON_BLOCK.exec(trimmed);
  if (codeBlockMatch) {
    const innerContent = codeBlockMatch[1];
    // Reject multiple code blocks or stray fences inside the block.
    if (innerContent.includes('```')) {
      throw new ExtractorServiceError(
        'AI output contained multiple or malformed code blocks.',
      );
    }
    jsonCandidate = innerContent.trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonCandidate);
  } catch {
    throw new ExtractorServiceError(
      'AI output was not valid JSON.',
    );
  }

  if (!isPlainObject(parsed)) {
    throw new ExtractorServiceError(
      'AI output must be a JSON object.',
    );
  }

  return parsed;
}

/**
 * Validates that parsed AI output contains all requested fields, no unexpected
 * or unsafe fields, and only primitive values or arrays of primitive values.
 */
export function validateExtractedOutput(
  parsed: Record<string, unknown>,
  requestedFields: readonly string[],
): Record<string, ExtractedValue> {
  const requestedSet = new Set(requestedFields);
  const actualKeys = Object.getOwnPropertyNames(parsed);

  const unexpectedKeys = actualKeys.filter(
    (key) => UNSAFE_FIELD_NAMES.has(key) || !requestedSet.has(key),
  );
  if (unexpectedKeys.length > 0) {
    throw new ExtractorServiceError(
      `AI output contained unexpected field(s): ${unexpectedKeys.join(', ')}.`,
    );
  }

  const missingKeys = requestedFields.filter(
    (field) => !Object.prototype.hasOwnProperty.call(parsed, field),
  );
  if (missingKeys.length > 0) {
    throw new ExtractorServiceError(
      `AI output is missing requested field(s): ${missingKeys.join(', ')}.`,
    );
  }

  const validatedData: Record<string, ExtractedValue> = {};
  for (const field of requestedFields) {
    const value = parsed[field];
    if (!isValidExtractedValue(value)) {
      throw new ExtractorServiceError(
        `AI output field "${field}" has an unsupported value type. Only primitives and primitive arrays are supported.`,
      );
    }
    validatedData[field] = value;
  }

  return validatedData;
}

/**
 * Extracts structured fields from source text by composing the extraction prompt
 * template (JSON format) and the core LLM service, then parsing and validating
 * the returned JSON object.
 */
export async function extractData(
  params: ExtractDataParams,
  deps: ExtractorDependencies = {},
): Promise<ExtractResult> {
  const validatedParams = validateExtractionInput(params);

  const rendered = renderPrompt('extraction', {
    ...validatedParams,
    format: 'json',
  });

  const generate = deps.generateAIResponse ?? generateAIResponse;
  const llmResponse = await generate(
    rendered.prompt,
    rendered.systemInstruction,
  );

  const parsedObject = parseExtractionJson(llmResponse.text);
  const data = validateExtractedOutput(parsedObject, validatedParams.fields);

  const missingFields = validatedParams.fields.filter(
    (field) => data[field] === null,
  );
  const extractedFields = validatedParams.fields.length - missingFields.length;

  return {
    data,
    model: llmResponse.model,
    requestedFields: validatedParams.fields,
    extractedFields,
    missingFields,
  };
}

