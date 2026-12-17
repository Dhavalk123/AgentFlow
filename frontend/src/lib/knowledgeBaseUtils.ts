import { isApiError } from '../api/client';
import type {
  KnowledgeBaseRagSourceSchema,
  KnowledgeBaseResponse,
  ToneOption,
} from '../types/api';

export const MAX_KB_NAME_LENGTH = 120;
export const MAX_KB_DESCRIPTION_LENGTH = 1_000;

export const MAX_UPLOAD_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_PDF_PAGES = 100;
export const MAX_INGEST_CHUNKS = 200;

export const DEFAULT_CHUNK_SIZE = 1_000;
export const DEFAULT_CHUNK_OVERLAP = 200;
export const MAX_CHUNK_SIZE = 20_000;

export function getValidMaxOverlap(
  chunkSizeRaw: string,
  maxChunkSize = MAX_CHUNK_SIZE,
): number {
  const trimmed = chunkSizeRaw.trim();
  if (!trimmed) {
    return maxChunkSize - 1;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maxChunkSize) {
    return maxChunkSize - 1;
  }
  return Math.max(0, parsed - 1);
}

export const MAX_KB_TEXT_QUERY_LENGTH = 10_000;
export const DEFAULT_TOP_K = 5;
export const MAX_TOP_K = 50;

export const RAG_TONE_OPTIONS: Array<{ value: ToneOption; label: string }> = [
  { value: 'neutral', label: 'Neutral (Default)' },
  { value: 'concise', label: 'Concise' },
  { value: 'professional', label: 'Professional' },
  { value: 'casual', label: 'Casual' },
];

export interface KbCreateValidationErrors {
  name?: string;
  description?: string;
}

export function validateKbCreateInput(
  name: string,
  description: string,
): { valid: boolean; trimmedName: string; trimmedDescription: string; errors: KbCreateValidationErrors } {
  const errors: KbCreateValidationErrors = {};
  const trimmedName = name.trim();
  const trimmedDescription = description.trim();

  if (!trimmedName) {
    errors.name = 'Knowledge base name is required.';
  } else if (trimmedName.length > MAX_KB_NAME_LENGTH) {
    errors.name = `Name cannot exceed ${MAX_KB_NAME_LENGTH} characters.`;
  }

  if (trimmedDescription.length > MAX_KB_DESCRIPTION_LENGTH) {
    errors.description = `Description cannot exceed ${MAX_KB_DESCRIPTION_LENGTH} characters.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    trimmedName,
    trimmedDescription,
    errors,
  };
}

export function filterKnowledgeBases(
  kbs: KnowledgeBaseResponse[],
  query: string,
): KnowledgeBaseResponse[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return kbs;
  }
  return kbs.filter(
    (kb) =>
      kb.name.toLowerCase().includes(q) ||
      (kb.description || '').toLowerCase().includes(q),
  );
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface FileValidationResult {
  valid: boolean;
  fileType: 'pdf' | 'txt' | null;
  error?: string;
}

const ALLOWED_PDF_MIME_TYPES = new Set(['application/pdf']);
const ALLOWED_TXT_MIME_TYPES = new Set(['text/plain']);

export function validateDocumentFile(file: File | null | undefined): FileValidationResult {
  if (!file) {
    return { valid: false, fileType: null, error: 'Please select a PDF or TXT file to upload.' };
  }

  const lowerName = (file.name || '').trim().toLowerCase();
  const normalizedMime = (file.type || '').split(';')[0].trim().toLowerCase();

  let detectedType: 'pdf' | 'txt' | null = null;
  if (lowerName.endsWith('.pdf')) {
    if (normalizedMime && !ALLOWED_PDF_MIME_TYPES.has(normalizedMime)) {
      return {
        valid: false,
        fileType: null,
        error: 'The selected .pdf file has a mismatched MIME type. Only genuine PDF documents are supported.',
      };
    }
    detectedType = 'pdf';
  } else if (lowerName.endsWith('.txt')) {
    if (normalizedMime && !ALLOWED_TXT_MIME_TYPES.has(normalizedMime)) {
      return {
        valid: false,
        fileType: null,
        error: 'The selected .txt file has a mismatched MIME type. Only UTF-8 plain text files are supported.',
      };
    }
    detectedType = 'txt';
  } else {
    return {
      valid: false,
      fileType: null,
      error: 'Unsupported file type. Only .pdf and UTF-8 .txt files are allowed.',
    };
  }

  if (file.size <= 0) {
    return {
      valid: false,
      fileType: detectedType,
      error: 'The selected file is empty (0 bytes). Please choose a non-empty document.',
    };
  }

  if (file.size > MAX_UPLOAD_FILE_SIZE_BYTES) {
    return {
      valid: false,
      fileType: detectedType,
      error: `File size (${formatFileSize(file.size)}) exceeds the 5 MB upload limit.`,
    };
  }

  return { valid: true, fileType: detectedType };
}

export interface ChunkSettingsValidation {
  valid: boolean;
  chunkSize?: number;
  overlap?: number;
  errors: {
    chunkSize?: string;
    overlap?: string;
  };
}

export function validateChunkSettings(
  chunkSizeInput: string,
  overlapInput: string,
): ChunkSettingsValidation {
  const errors: { chunkSize?: string; overlap?: string } = {};

  const trimmedSize = chunkSizeInput.trim();
  const trimmedOverlap = overlapInput.trim();

  let resolvedSize = DEFAULT_CHUNK_SIZE;
  if (trimmedSize !== '') {
    if (!/^-?\d+$/.test(trimmedSize)) {
      errors.chunkSize = 'Segment size must be a whole number.';
    } else {
      const parsed = Number(trimmedSize);
      if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > MAX_CHUNK_SIZE) {
        errors.chunkSize = `Segment size must be between 1 and ${MAX_CHUNK_SIZE.toLocaleString()} characters.`;
      } else {
        resolvedSize = parsed;
      }
    }
  }

  let resolvedOverlap = DEFAULT_CHUNK_OVERLAP;
  if (trimmedOverlap !== '') {
    if (!/^-?\d+$/.test(trimmedOverlap)) {
      errors.overlap = 'Shared text overlap must be a whole number.';
    } else {
      const parsed = Number(trimmedOverlap);
      if (!Number.isSafeInteger(parsed) || parsed < 0) {
        errors.overlap = 'Shared text overlap must be 0 or greater.';
      } else {
        resolvedOverlap = parsed;
      }
    }
  }

  if (!errors.chunkSize && !errors.overlap && resolvedOverlap >= resolvedSize) {
    errors.overlap = `Shared text overlap (${resolvedOverlap}) must be smaller than segment size (${resolvedSize}).`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    chunkSize: resolvedSize,
    overlap: resolvedOverlap,
    errors,
  };
}

export interface SearchAskValidationResult {
  valid: boolean;
  trimmedText: string;
  topK: number;
  minScore?: number;
  errors: {
    text?: string;
    topK?: string;
    minScore?: string;
  };
}

export function validateSearchOrAskInput(options: {
  text: string;
  textLabel: string;
  topKInput: string;
  minScoreInput: string;
}): SearchAskValidationResult {
  const errors: { text?: string; topK?: string; minScore?: string } = {};
  const trimmedText = options.text.trim();

  if (!trimmedText) {
    errors.text = `Please enter a ${options.textLabel.toLowerCase()}.`;
  } else if (trimmedText.length > MAX_KB_TEXT_QUERY_LENGTH) {
    errors.text = `${options.textLabel} cannot exceed ${MAX_KB_TEXT_QUERY_LENGTH.toLocaleString()} characters.`;
  }

  let topK = DEFAULT_TOP_K;
  const trimmedTopK = options.topKInput.trim();
  if (trimmedTopK !== '') {
    if (!/^-?\d+$/.test(trimmedTopK)) {
      errors.topK = 'Maximum results must be a whole number.';
    } else {
      const parsed = Number(trimmedTopK);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_TOP_K) {
        errors.topK = `Maximum results must be between 1 and ${MAX_TOP_K}.`;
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
    topK,
    minScore,
    errors,
  };
}

export function formatSimilarityScore(score: number | null | undefined): {
  numericLabel: string;
  descriptor: string;
  toneClassName: string;
} {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return {
      numericLabel: '—',
      descriptor: 'Unavailable',
      toneClassName: 'text-[#475569] border-[#E2E8F0] bg-[#F0F2F8]',
    };
  }
  const numericLabel = score.toFixed(3);
  if (score >= 0.7) {
    return {
      numericLabel,
      descriptor: 'High similarity',
      toneClassName: 'text-[#065F46] border-[#A7F3D0] bg-[#D1FAE5]',
    };
  }
  if (score >= 0.4) {
    return {
      numericLabel,
      descriptor: 'Moderate similarity',
      toneClassName: 'text-[#1E40AF] border-[#BFDBFE] bg-[#DBEAFE]',
    };
  }
  if (score >= 0) {
    return {
      numericLabel,
      descriptor: 'Low similarity',
      toneClassName: 'text-[#9A3412] border-[#FED7AA] bg-[#FFEDD5]',
    };
  }
  return {
    numericLabel,
    descriptor: 'Negative similarity',
    toneClassName: 'text-[#BE123C] border-[#FECDD3] bg-[#FFE4E6]',
  };
}

export function splitSourcesByCitation(sources: KnowledgeBaseRagSourceSchema[]): {
  citedSources: KnowledgeBaseRagSourceSchema[];
  uncitedSources: KnowledgeBaseRagSourceSchema[];
} {
  const citedSources: KnowledgeBaseRagSourceSchema[] = [];
  const uncitedSources: KnowledgeBaseRagSourceSchema[] = [];
  for (const src of sources) {
    if (src.cited) {
      citedSources.push(src);
    } else {
      uncitedSources.push(src);
    }
  }
  return { citedSources, uncitedSources };
}

export interface AnswerSegment {
  type: 'text' | 'citation';
  content: string;
  reference?: string;
}

const CITATION_SPLIT_RE = /(\[Source\s+\d+\])/g;

export function tokenizeAnswerWithCitations(
  answer: string,
  validReferences: Set<string>,
): AnswerSegment[] {
  if (!answer) {
    return [];
  }
  const parts = answer.split(CITATION_SPLIT_RE);
  return parts
    .filter((part) => part.length > 0)
    .map((part) => {
      if (part.startsWith('[Source') && part.endsWith(']')) {
        const normalized = part.replace(/\s+/, ' ');
        if (validReferences.has(normalized)) {
          return {
            type: 'citation',
            content: normalized,
            reference: normalized,
          };
        }
      }
      return {
        type: 'text',
        content: part,
      };
    });
}

export function isUncertainIngestionError(error: unknown): boolean {
  return isApiError(error) && (error.isNetworkError || error.isTimeout);
}
