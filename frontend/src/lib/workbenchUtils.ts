import {
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  DEFAULT_TOP_K,
  MAX_CHUNK_SIZE,
  validateChunkSettings,
} from './knowledgeBaseUtils';
import type {
  ChunkDocumentResponse,
  DocumentProcessResponse,
  EmbeddingPurpose,
  ExtractionFieldType,
  RagChunkInput,
  RagSourceSchema,
  SummaryFormat,
  SummaryLength,
  ToneOption,
} from '../types/api';

// Verified standalone backend limits (llm_service, extractor_service, chunking_service, embedding_service, retrieval_service)
export const MAX_PROMPT_LENGTH = 10_000;
export const MAX_SYSTEM_INSTRUCTION_LENGTH = 4_000;
export const MAX_SUMMARIZE_TEXT_LENGTH = 10_000;
export const MAX_EXTRACT_FIELDS_COUNT = 25;
export const MAX_EXTRACT_FIELD_NAME_LENGTH = 64;
export const MAX_CHUNK_INPUT_LENGTH = 500_000;
export const MAX_CHUNK_COUNT = 2_000;
export const MAX_EMBEDDING_TEXT_LENGTH = 10_000;
export const MAX_RETRIEVAL_CHUNKS = 50;
export const DEFAULT_RETRIEVAL_TOP_K = DEFAULT_TOP_K;

const SAFE_FIELD_NAME_RE = /^[a-zA-Z0-9_ -]{1,64}$/;
const UNSAFE_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__class__',
  '__dict__',
  '__globals__',
  '__builtins__',
]);

export type WorkbenchUtilityId =
  | 'overview'
  | 'playground'
  | 'prompts'
  | 'summarize'
  | 'extract'
  | 'documents'
  | 'embeddings'
  | 'retrieval'
  | 'rag';

export interface WorkbenchUtilityMeta {
  id: Exclude<WorkbenchUtilityId, 'overview'>;
  group: 'text-ai' | 'docs-data' | 'search-answers';
  groupLabel: string;
  title: string;
  technicalName: string;
  endpoint: string;
  trackedInHistory: boolean;
  description: string;
}

export const WORKBENCH_UTILITIES: WorkbenchUtilityMeta[] = [
  {
    id: 'playground',
    group: 'text-ai',
    groupLabel: 'Text & AI',
    title: 'AI Playground',
    technicalName: 'LLM Generation',
    endpoint: 'POST /api/llm/generate',
    trackedInHistory: true,
    description:
      'Generate direct AI responses with an optional system instruction using Gemini.',
  },
  {
    id: 'prompts',
    group: 'text-ai',
    groupLabel: 'Text & AI',
    title: 'Prompt Builder',
    technicalName: 'Prompt Rendering',
    endpoint: 'POST /api/prompts/render',
    trackedInHistory: false,
    description:
      'Fill registered backend templates with variables and preview exact instructions without calling the AI model.',
  },
  {
    id: 'summarize',
    group: 'text-ai',
    groupLabel: 'Text & AI',
    title: 'Text Summarization',
    technicalName: 'Summarization',
    endpoint: 'POST /api/summarize',
    trackedInHistory: true,
    description:
      'Condense long text into paragraph or bulleted summaries with length and tone controls.',
  },
  {
    id: 'extract',
    group: 'text-ai',
    groupLabel: 'Text & AI',
    title: 'Information Extraction',
    technicalName: 'Structured Extraction',
    endpoint: 'POST /api/extract',
    trackedInHistory: true,
    description:
      'Pull typed JSON fields (string, number, boolean) directly from unstructured text.',
  },
  {
    id: 'documents',
    group: 'docs-data',
    groupLabel: 'Documents & Data',
    title: 'Document Processing',
    technicalName: 'Extraction & Chunking',
    endpoint: 'POST /api/documents/process & /chunk',
    trackedInHistory: false,
    description:
      'Extract clean text from PDF/TXT files and split raw text into overlapping segments without storing to a knowledge base.',
  },
  {
    id: 'embeddings',
    group: 'docs-data',
    groupLabel: 'Documents & Data',
    title: 'Text Embeddings',
    technicalName: 'Numerical Representation',
    endpoint: 'POST /api/embeddings/generate',
    trackedInHistory: false,
    description:
      'Convert text into a 3,072-dimension vector for document indexing or search queries.',
  },
  {
    id: 'retrieval',
    group: 'search-answers',
    groupLabel: 'Search & Answers',
    title: 'Smart Retrieval',
    technicalName: 'Semantic Search (Stateless)',
    endpoint: 'POST /api/retrieval/search',
    trackedInHistory: false,
    description:
      'Chunk source text, generate embeddings, and rank matching segments by similarity score.',
  },
  {
    id: 'rag',
    group: 'search-answers',
    groupLabel: 'Search & Answers',
    title: 'RAG Playground',
    technicalName: 'Stateless Grounded Q&A',
    endpoint: 'POST /api/rag/ask',
    trackedInHistory: true,
    description:
      'Answer a question strictly from supplied text or pre-chunked segments with source citations.',
  },
];

export const TONE_SELECT_OPTIONS: Array<{ value: ToneOption; label: string }> = [
  { value: 'neutral', label: 'Neutral (Default)' },
  { value: 'concise', label: 'Concise' },
  { value: 'professional', label: 'Professional' },
  { value: 'casual', label: 'Casual' },
];

export const SUMMARY_LENGTH_OPTIONS: Array<{ value: SummaryLength; label: string }> = [
  { value: 'short', label: 'Short' },
  { value: 'medium', label: 'Medium (Default)' },
  { value: 'long', label: 'Long' },
];

export const SUMMARY_FORMAT_OPTIONS: Array<{ value: SummaryFormat; label: string }> = [
  { value: 'paragraph', label: 'Paragraph (Default)' },
  { value: 'bullets', label: 'Bulleted List' },
];

export const EMBEDDING_PURPOSE_OPTIONS: Array<{
  value: EmbeddingPurpose;
  label: string;
}> = [
  { value: 'document', label: 'Document indexing (Default)' },
  { value: 'query', label: 'Search query' },
];

export function validatePlaygroundInput(options: {
  prompt: string;
  systemInstruction: string;
}): {
  valid: boolean;
  trimmedPrompt: string;
  trimmedSystemInstruction?: string;
  errors: { prompt?: string; systemInstruction?: string };
} {
  const errors: { prompt?: string; systemInstruction?: string } = {};
  const trimmedPrompt = options.prompt.trim();
  const trimmedSys = options.systemInstruction.trim();

  if (!trimmedPrompt) {
    errors.prompt = 'Please enter a prompt before generating a response.';
  } else if (trimmedPrompt.length > MAX_PROMPT_LENGTH) {
    errors.prompt = `Prompt cannot exceed ${MAX_PROMPT_LENGTH.toLocaleString()} characters.`;
  }

  if (trimmedSys.length > MAX_SYSTEM_INSTRUCTION_LENGTH) {
    errors.systemInstruction = `System instruction cannot exceed ${MAX_SYSTEM_INSTRUCTION_LENGTH.toLocaleString()} characters.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    trimmedPrompt,
    ...(trimmedSys ? { trimmedSystemInstruction: trimmedSys } : {}),
    errors,
  };
}

export function validateSummarizeInput(text: string): {
  valid: boolean;
  trimmedText: string;
  error?: string;
} {
  const trimmed = text.trim();
  if (!trimmed) {
    return { valid: false, trimmedText: trimmed, error: 'Please enter source text to summarize.' };
  }
  if (trimmed.length > MAX_SUMMARIZE_TEXT_LENGTH) {
    return {
      valid: false,
      trimmedText: trimmed,
      error: `Source text cannot exceed ${MAX_SUMMARIZE_TEXT_LENGTH.toLocaleString()} characters.`,
    };
  }
  return { valid: true, trimmedText: trimmed };
}

export interface ExtractFieldDraft {
  id: string;
  name: string;
  fieldType: ExtractionFieldType;
}

export function validateExtractionInput(options: {
  text: string;
  fields: ExtractFieldDraft[];
}): {
  valid: boolean;
  trimmedText: string;
  normalizedFields: string[];
  fieldTypes: Record<string, ExtractionFieldType>;
  errors: { text?: string; fields?: string };
} {
  const errors: { text?: string; fields?: string } = {};
  const trimmedText = options.text.trim();

  if (!trimmedText) {
    errors.text = 'Please supply source text to extract information from.';
  } else if (trimmedText.length > MAX_PROMPT_LENGTH) {
    errors.text = `Source text cannot exceed ${MAX_PROMPT_LENGTH.toLocaleString()} characters.`;
  }

  if (options.fields.length === 0) {
    errors.fields = 'Add at least 1 field to extract.';
  } else if (options.fields.length > MAX_EXTRACT_FIELDS_COUNT) {
    errors.fields = `Cannot request more than ${MAX_EXTRACT_FIELDS_COUNT} fields at once.`;
  }

  const normalizedFields: string[] = [];
  const fieldTypes: Record<string, ExtractionFieldType> = {};
  const seenLower = new Set<string>();

  for (const entry of options.fields) {
    const cleanName = entry.name.trim();
    if (!cleanName) {
      errors.fields = 'Every extraction field must have a non-empty name.';
      break;
    }
    if (cleanName.length > MAX_EXTRACT_FIELD_NAME_LENGTH || !SAFE_FIELD_NAME_RE.test(cleanName)) {
      errors.fields = `Invalid field name "${cleanName}". Use 1–64 letters, numbers, spaces, "_" or "-".`;
      break;
    }
    if (UNSAFE_KEYS.has(cleanName)) {
      errors.fields = `Field name "${cleanName}" is not permitted.`;
      break;
    }
    const lower = cleanName.toLowerCase();
    if (seenLower.has(lower)) {
      errors.fields = `Duplicate field name "${cleanName}" is not allowed.`;
      break;
    }
    seenLower.add(lower);
    normalizedFields.push(cleanName);
    fieldTypes[cleanName] = entry.fieldType;
  }

  return {
    valid: Object.keys(errors).length === 0,
    trimmedText,
    normalizedFields,
    fieldTypes,
    errors,
  };
}

export function validateStandaloneChunkInput(options: {
  text: string;
  chunkSizeInput: string;
  overlapInput: string;
}): {
  valid: boolean;
  chunkSize?: number;
  overlap?: number;
  errors: { text?: string; chunkSize?: string; overlap?: string };
} {
  const chunkCheck = validateChunkSettings(options.chunkSizeInput, options.overlapInput);
  const errors: { text?: string; chunkSize?: string; overlap?: string } = {
    ...chunkCheck.errors,
  };

  if (!options.text.trim()) {
    errors.text = 'Please enter text to split into segments.';
  } else if (options.text.length > MAX_CHUNK_INPUT_LENGTH) {
    errors.text = `Input text cannot exceed ${MAX_CHUNK_INPUT_LENGTH.toLocaleString()} characters.`;
  }

  // Also check explicit integer ceiling sanity notice when both provided
  if (chunkCheck.chunkSize && chunkCheck.chunkSize > MAX_CHUNK_SIZE) {
    errors.chunkSize = `Chunk size cannot exceed ${MAX_CHUNK_SIZE.toLocaleString()} characters.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    chunkSize: chunkCheck.chunkSize,
    overlap: chunkCheck.overlap,
    errors,
  };
}

export function validateEmbeddingInput(text: string): {
  valid: boolean;
  trimmedText: string;
  error?: string;
} {
  const trimmed = text.trim();
  if (!trimmed) {
    return { valid: false, trimmedText: trimmed, error: 'Please enter text to embed.' };
  }
  if (trimmed.length > MAX_EMBEDDING_TEXT_LENGTH) {
    return {
      valid: false,
      trimmedText: trimmed,
      error: `Embedding text cannot exceed ${MAX_EMBEDDING_TEXT_LENGTH.toLocaleString()} characters.`,
    };
  }
  return { valid: true, trimmedText: trimmed };
}

export interface EmbeddingVectorStats {
  dimensions: number;
  min: number;
  max: number;
  mean: number;
  l2Norm: number;
  nonZeroCount: number;
}

/**
 * Computes deterministic descriptive statistics directly from the returned embedding numbers.
 * Labels must never claim individual indices correspond to human semantic concepts.
 */
export function computeEmbeddingStats(embedding: number[]): EmbeddingVectorStats | null {
  if (!Array.isArray(embedding) || embedding.length === 0) {
    return null;
  }
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sumSq = 0;
  let nonZeroCount = 0;

  for (const val of embedding) {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return null;
    }
    if (val < min) min = val;
    if (val > max) max = val;
    sum += val;
    sumSq += val * val;
    if (val !== 0) nonZeroCount += 1;
  }

  return {
    dimensions: embedding.length,
    min,
    max,
    mean: sum / embedding.length,
    l2Norm: Math.sqrt(sumSq),
    nonZeroCount,
  };
}

export function validateRetrievalPlaygroundInput(options: {
  text: string;
  query: string;
  chunkSizeInput: string;
  overlapInput: string;
  topKInput: string;
  minScoreInput: string;
}): {
  valid: boolean;
  trimmedText: string;
  trimmedQuery: string;
  chunkSize?: number;
  overlap?: number;
  topK?: number;
  minScore?: number;
  errors: {
    text?: string;
    query?: string;
    chunkSize?: string;
    overlap?: string;
    topK?: string;
    minScore?: string;
  };
} {
  const errors: {
    text?: string;
    query?: string;
    chunkSize?: string;
    overlap?: string;
    topK?: string;
    minScore?: string;
  } = {};

  const trimmedText = options.text.trim();
  const trimmedQuery = options.query.trim();

  if (!trimmedText) {
    errors.text = 'Please supply candidate text to search across.';
  }
  if (!trimmedQuery) {
    errors.query = 'Please enter a search query.';
  } else if (trimmedQuery.length > MAX_PROMPT_LENGTH) {
    errors.query = `Query cannot exceed ${MAX_PROMPT_LENGTH.toLocaleString()} characters.`;
  }

  const chunkCheck = validateChunkSettings(options.chunkSizeInput, options.overlapInput);
  if (chunkCheck.errors.chunkSize) errors.chunkSize = chunkCheck.errors.chunkSize;
  if (chunkCheck.errors.overlap) errors.overlap = chunkCheck.errors.overlap;

  let topK: number | undefined;
  const trimmedTopK = options.topKInput.trim();
  if (trimmedTopK !== '') {
    if (!/^-?\d+$/.test(trimmedTopK)) {
      errors.topK = 'Matching results limit (topK) must be a whole number.';
    } else {
      const parsed = Number(trimmedTopK);
      if (parsed < 1 || parsed > MAX_RETRIEVAL_CHUNKS) {
        errors.topK = `Matching results limit must be between 1 and ${MAX_RETRIEVAL_CHUNKS}.`;
      } else {
        topK = parsed;
      }
    }
  }

  let minScore: number | undefined;
  const trimmedMinScore = options.minScoreInput.trim();
  if (trimmedMinScore !== '') {
    const parsed = Number(trimmedMinScore);
    if (!Number.isFinite(parsed) || parsed < -1 || parsed > 1) {
      errors.minScore = 'Minimum relevance score must be between -1 and 1.';
    } else {
      minScore = parsed;
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    trimmedText,
    trimmedQuery,
    chunkSize: chunkCheck.chunkSize,
    overlap: chunkCheck.overlap,
    topK,
    minScore,
    errors,
  };
}

export function validateRagPlaygroundInput(options: {
  question: string;
  sourceMode: 'text' | 'chunks';
  text: string;
  chunksJson: string;
  chunkSizeInput: string;
  overlapInput: string;
  topKInput: string;
  minScoreInput: string;
}): {
  valid: boolean;
  trimmedQuestion: string;
  trimmedText?: string;
  parsedChunks?: RagChunkInput[];
  chunkSize?: number;
  overlap?: number;
  topK?: number;
  minScore?: number;
  errors: {
    question?: string;
    text?: string;
    chunks?: string;
    chunkSize?: string;
    overlap?: string;
    topK?: string;
    minScore?: string;
  };
} {
  const errors: {
    question?: string;
    text?: string;
    chunks?: string;
    chunkSize?: string;
    overlap?: string;
    topK?: string;
    minScore?: string;
  } = {};

  const trimmedQuestion = options.question.trim();
  if (!trimmedQuestion) {
    errors.question = 'Please enter a question to answer.';
  } else if (trimmedQuestion.length > MAX_PROMPT_LENGTH) {
    errors.question = `Question cannot exceed ${MAX_PROMPT_LENGTH.toLocaleString()} characters.`;
  }

  let trimmedText: string | undefined;
  let parsedChunks: RagChunkInput[] | undefined;

  if (options.sourceMode === 'text') {
    const t = options.text.trim();
    if (!t) {
      errors.text = 'Please enter source information text for RAG grounding.';
    } else {
      trimmedText = t;
    }
    const chunkCheck = validateChunkSettings(options.chunkSizeInput, options.overlapInput);
    if (chunkCheck.errors.chunkSize) errors.chunkSize = chunkCheck.errors.chunkSize;
    if (chunkCheck.errors.overlap) errors.overlap = chunkCheck.errors.overlap;
  } else {
    try {
      const raw = JSON.parse(options.chunksJson);
      if (!Array.isArray(raw) || raw.length === 0) {
        errors.chunks = 'Chunks JSON must be a non-empty array.';
      } else if (raw.length > MAX_RETRIEVAL_CHUNKS) {
        errors.chunks = `Standalone RAG supports at most ${MAX_RETRIEVAL_CHUNKS} chunks.`;
      } else {
        const seenIds = new Set<number>();
        const validated: RagChunkInput[] = [];
        for (const item of raw) {
          if (typeof item !== 'object' || item === null) {
            errors.chunks = 'Each chunk entry must be an object with integer "id" and string "text".';
            break;
          }
          const rec = item as Record<string, unknown>;
          if (typeof rec.id !== 'number' || !Number.isInteger(rec.id) || rec.id <= 0) {
            errors.chunks = 'Every chunk must have a unique positive integer "id".';
            break;
          }
          if (seenIds.has(rec.id)) {
            errors.chunks = `Duplicate chunk ID ${rec.id} is not allowed.`;
            break;
          }
          if (typeof rec.text !== 'string' || !rec.text.trim()) {
            errors.chunks = `Chunk #${rec.id} must include non-empty "text".`;
            break;
          }
          seenIds.add(rec.id);
          validated.push({
            id: rec.id,
            text: rec.text,
            ...(typeof rec.startIndex === 'number' ? { startIndex: rec.startIndex } : {}),
            ...(typeof rec.endIndex === 'number' ? { endIndex: rec.endIndex } : {}),
            ...(typeof rec.characterCount === 'number'
              ? { characterCount: rec.characterCount }
              : {}),
            ...(typeof rec.metadata === 'object' && rec.metadata !== null && !Array.isArray(rec.metadata)
              ? { metadata: rec.metadata as Record<string, unknown> }
              : {}),
          });
        }
        if (!errors.chunks) {
          parsedChunks = validated;
        }
      }
    } catch {
      errors.chunks = 'Chunks must be valid JSON matching [{"id": 1, "text": "..."}].';
    }
  }

  let topK: number | undefined;
  const trimmedTopK = options.topKInput.trim();
  if (trimmedTopK !== '') {
    if (!/^-?\d+$/.test(trimmedTopK)) {
      errors.topK = 'Top K must be a whole number.';
    } else {
      const parsed = Number(trimmedTopK);
      if (parsed < 1 || parsed > MAX_RETRIEVAL_CHUNKS) {
        errors.topK = `Top K must be between 1 and ${MAX_RETRIEVAL_CHUNKS}.`;
      } else {
        topK = parsed;
      }
    }
  }

  let minScore: number | undefined;
  const trimmedMin = options.minScoreInput.trim();
  if (trimmedMin !== '') {
    const parsed = Number(trimmedMin);
    if (!Number.isFinite(parsed) || parsed < -1 || parsed > 1) {
      errors.minScore = 'Minimum relevance score must be between -1 and 1.';
    } else {
      minScore = parsed;
    }
  }

  const chunkCheck =
    options.sourceMode === 'text'
      ? validateChunkSettings(options.chunkSizeInput, options.overlapInput)
      : { chunkSize: undefined, overlap: undefined };

  return {
    valid: Object.keys(errors).length === 0,
    trimmedQuestion,
    ...(trimmedText ? { trimmedText } : {}),
    ...(parsedChunks ? { parsedChunks } : {}),
    chunkSize: chunkCheck.chunkSize,
    overlap: chunkCheck.overlap,
    topK,
    minScore,
    errors,
  };
}

export function splitStandaloneRagSources(sources: RagSourceSchema[]): {
  citedSources: RagSourceSchema[];
  retrievedOnlySources: RagSourceSchema[];
} {
  const citedSources: RagSourceSchema[] = [];
  const retrievedOnlySources: RagSourceSchema[] = [];
  for (const s of sources) {
    if (s.cited) citedSources.push(s);
    else retrievedOnlySources.push(s);
  }
  return { citedSources, retrievedOnlySources };
}

export function filterDocumentChunks<
  T extends DocumentProcessResponse['chunks'][number] | ChunkDocumentResponse['chunks'][number],
>(chunks: T[], searchQuery: string): T[] {
  const q = searchQuery.trim().toLowerCase();
  if (!q) return chunks;
  return chunks.filter(
    (c) => String(c.id).includes(q) || c.text.toLowerCase().includes(q),
  );
}

export { DEFAULT_CHUNK_OVERLAP, DEFAULT_CHUNK_SIZE };
