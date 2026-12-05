import {
  MAX_PROMPT_LENGTH,
  MAX_SYSTEM_INSTRUCTION_LENGTH,
} from './llm.service.js';
import { extractionPrompt } from './prompts/extraction.prompt.js';
import { generalPrompt } from './prompts/general.prompt.js';
import { summarizationPrompt } from './prompts/summarization.prompt.js';
import type {
  PromptTemplate,
  PromptTemplateId,
  PromptTemplateInfo,
  PromptTemplateParamsMap,
  PromptTemplateRegistry,
  RenderedPrompt,
  TemplateParameterSpec,
} from './prompts/types.js';

export type PromptErrorCode =
  | 'TEMPLATE_NOT_FOUND'
  | 'INVALID_PARAMETERS'
  | 'PROMPT_TOO_LONG';

/**
 * Framework-agnostic error raised by the prompt service so HTTP routes and
 * internal modules can handle template validation errors consistently.
 */
export class PromptServiceError extends Error {
  readonly statusCode: number;
  readonly code: PromptErrorCode;

  constructor(message: string, statusCode: number, code: PromptErrorCode) {
    super(message);
    this.name = 'PromptServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const PROMPT_TEMPLATES: PromptTemplateRegistry = {
  summarization: summarizationPrompt,
  extraction: extractionPrompt,
  general: generalPrompt,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateParameterValue(
  spec: TemplateParameterSpec,
  value: unknown,
): void {
  if (value === undefined) {
    if (spec.required) {
      throw new PromptServiceError(
        `Missing required parameter "${spec.name}".`,
        400,
        'INVALID_PARAMETERS',
      );
    }
    return;
  }

  if (spec.type === 'string') {
    if (typeof value !== 'string') {
      throw new PromptServiceError(
        `Parameter "${spec.name}" must be a string.`,
        400,
        'INVALID_PARAMETERS',
      );
    }
    if (spec.required && !value.trim()) {
      throw new PromptServiceError(
        `Parameter "${spec.name}" cannot be empty.`,
        400,
        'INVALID_PARAMETERS',
      );
    }
    return;
  }

  if (spec.type === 'string[]') {
    if (!Array.isArray(value)) {
      throw new PromptServiceError(
        `Parameter "${spec.name}" must be an array of strings.`,
        400,
        'INVALID_PARAMETERS',
      );
    }
    if (spec.required && value.length === 0) {
      throw new PromptServiceError(
        `Parameter "${spec.name}" must contain at least one item.`,
        400,
        'INVALID_PARAMETERS',
      );
    }
    const hasInvalidItem = value.some(
      (item) => typeof item !== 'string' || !item.trim(),
    );
    if (hasInvalidItem) {
      throw new PromptServiceError(
        `Every item in "${spec.name}" must be a non-empty string.`,
        400,
        'INVALID_PARAMETERS',
      );
    }
    return;
  }

  if (spec.type === 'enum') {
    if (
      typeof value !== 'string' ||
      !spec.allowedValues?.includes(value)
    ) {
      const allowed = spec.allowedValues?.join(', ') ?? '';
      throw new PromptServiceError(
        `Invalid value for "${spec.name}". Allowed values: ${allowed}.`,
        400,
        'INVALID_PARAMETERS',
      );
    }
  }
}

function validateParametersForTemplate(
  template: PromptTemplateInfo,
  rawParams: unknown,
): Record<string, unknown> {
  if (!isPlainObject(rawParams)) {
    throw new PromptServiceError(
      'Template "params" must be a JSON object.',
      400,
      'INVALID_PARAMETERS',
    );
  }

  const allowedKeys = new Set(template.parameters.map((spec) => spec.name));
  const unknownKeys = Object.keys(rawParams).filter(
    (key) => !allowedKeys.has(key),
  );
  if (unknownKeys.length > 0) {
    throw new PromptServiceError(
      `Unsupported parameter(s) for template "${template.id}": ${unknownKeys.join(', ')}.`,
      400,
      'INVALID_PARAMETERS',
    );
  }

  for (const spec of template.parameters) {
    validateParameterValue(spec, rawParams[spec.name]);
  }

  return rawParams;
}

function validateRenderedLengths(rendered: RenderedPrompt): void {
  const promptLength = rendered.prompt.trim().length;
  if (promptLength === 0) {
    throw new PromptServiceError(
      'Rendered prompt cannot be empty.',
      400,
      'INVALID_PARAMETERS',
    );
  }

  if (promptLength > MAX_PROMPT_LENGTH) {
    throw new PromptServiceError(
      `Rendered prompt exceeds maximum length of ${MAX_PROMPT_LENGTH} characters.`,
      400,
      'PROMPT_TOO_LONG',
    );
  }

  if (
    rendered.systemInstruction !== undefined &&
    rendered.systemInstruction.trim().length > MAX_SYSTEM_INSTRUCTION_LENGTH
  ) {
    throw new PromptServiceError(
      `Rendered system instruction exceeds maximum length of ${MAX_SYSTEM_INSTRUCTION_LENGTH} characters.`,
      400,
      'PROMPT_TOO_LONG',
    );
  }
}

/**
 * Returns metadata for all registered prompt templates without exposing render functions.
 */
export function listPromptTemplates(): PromptTemplateInfo[] {
  return Object.values(PROMPT_TEMPLATES).map(
    ({ id, name, description, parameters }) => ({
      id,
      name,
      description,
      parameters,
    }),
  );
}

/**
 * Union of all concrete template definitions stored in PROMPT_TEMPLATES.
 */
export type AnyPromptTemplate = PromptTemplateRegistry[PromptTemplateId];

/**
 * Looks up a template by ID from the registry or throws TEMPLATE_NOT_FOUND.
 */
export function getPromptTemplate<K extends PromptTemplateId>(
  templateId: K,
): PromptTemplate<K>;
export function getPromptTemplate(templateId: string): AnyPromptTemplate;
export function getPromptTemplate(templateId: string): AnyPromptTemplate {
  const normalizedId = typeof templateId === 'string' ? templateId.trim() : '';

  if (
    !normalizedId ||
    !Object.prototype.hasOwnProperty.call(PROMPT_TEMPLATES, normalizedId)
  ) {
    const available = Object.keys(PROMPT_TEMPLATES).join(', ');
    throw new PromptServiceError(
      `Template "${normalizedId || templateId}" not found. Available templates: ${available}.`,
      404,
      'TEMPLATE_NOT_FOUND',
    );
  }

  return PROMPT_TEMPLATES[normalizedId as PromptTemplateId];
}

/**
 * Selects a registered template, validates its parameters, renders the prompt
 * and systemInstruction, and enforces LLM service length limits.
 */
export function renderPrompt<K extends PromptTemplateId>(
  templateId: K,
  params: PromptTemplateParamsMap[K],
): RenderedPrompt;
export function renderPrompt(
  templateId: string,
  params: unknown,
): RenderedPrompt;
export function renderPrompt(
  templateId: string,
  params: unknown,
): RenderedPrompt {
  const template = getPromptTemplate(templateId);
  const validatedParams = validateParametersForTemplate(template, params);

  let rendered: RenderedPrompt;
  switch (template.id) {
    case 'summarization':
      rendered = template.render(
        validatedParams as unknown as PromptTemplateParamsMap['summarization'],
      );
      break;
    case 'extraction':
      rendered = template.render(
        validatedParams as unknown as PromptTemplateParamsMap['extraction'],
      );
      break;
    case 'general':
      rendered = template.render(
        validatedParams as unknown as PromptTemplateParamsMap['general'],
      );
      break;
  }

  validateRenderedLengths(rendered);

  return rendered;
}
