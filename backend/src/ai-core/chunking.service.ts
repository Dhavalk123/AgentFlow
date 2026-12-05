export const DEFAULT_CHUNK_SIZE = 1_000;
export const DEFAULT_CHUNK_OVERLAP = 200;
export const MAX_CHUNKING_INPUT_LENGTH = 500_000;
export const MAX_CHUNK_SIZE = 20_000;
export const MAX_CHUNK_COUNT = 2_000;

export type ChunkingErrorCode =
  | 'INVALID_CHUNKING_INPUT'
  | 'INVALID_CHUNK_OPTIONS'
  | 'CHUNKING_LIMIT_EXCEEDED';

/**
 * Framework-agnostic error raised when chunkText receives invalid text,
 * invalid chunkSize/overlap options, or input exceeding resource limits.
 */
export class ChunkingServiceError extends Error {
  readonly statusCode: number;
  readonly code: ChunkingErrorCode;

  constructor(message: string, statusCode: number, code: ChunkingErrorCode) {
    super(message);
    this.name = 'ChunkingServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface ChunkTextOptions {
  chunkSize?: number;
  overlap?: number;
}

/**
 * Represents a single text chunk sliced using [startIndex, endIndex)
 * (inclusive startIndex, exclusive endIndex).
 */
export interface TextChunk {
  id: number;
  text: string;
  startIndex: number;
  endIndex: number;
  characterCount: number;
}

function validateChunkOptions(options: ChunkTextOptions): {
  chunkSize: number;
  overlap: number;
} {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const overlap = options.overlap ?? DEFAULT_CHUNK_OVERLAP;

  if (
    typeof chunkSize !== 'number' ||
    !Number.isInteger(chunkSize) ||
    chunkSize <= 0
  ) {
    throw new ChunkingServiceError(
      'Parameter "chunkSize" must be a positive integer.',
      400,
      'INVALID_CHUNK_OPTIONS',
    );
  }

  if (chunkSize > MAX_CHUNK_SIZE) {
    throw new ChunkingServiceError(
      `Parameter "chunkSize" cannot exceed ${MAX_CHUNK_SIZE} characters.`,
      400,
      'INVALID_CHUNK_OPTIONS',
    );
  }

  if (
    typeof overlap !== 'number' ||
    !Number.isInteger(overlap) ||
    overlap < 0
  ) {
    throw new ChunkingServiceError(
      'Parameter "overlap" must be a non-negative integer.',
      400,
      'INVALID_CHUNK_OPTIONS',
    );
  }

  if (overlap >= chunkSize) {
    throw new ChunkingServiceError(
      `Parameter "overlap" (${overlap}) must be smaller than "chunkSize" (${chunkSize}).`,
      400,
      'INVALID_CHUNK_OPTIONS',
    );
  }

  return { chunkSize, overlap };
}

/**
 * Splits text into overlapping fixed-size character windows.
 *
 * `startIndex` is inclusive and `endIndex` is exclusive (`text.slice(startIndex, endIndex)`),
 * so `endIndex - startIndex === characterCount`.
 */
export function chunkText(
  text: string,
  options: ChunkTextOptions = {},
): TextChunk[] {
  if (typeof text !== 'string') {
    throw new ChunkingServiceError(
      'Parameter "text" must be a non-empty string.',
      400,
      'INVALID_CHUNKING_INPUT',
    );
  }

  const normalized = text.trim();
  if (!normalized) {
    throw new ChunkingServiceError(
      'Parameter "text" cannot be empty.',
      400,
      'INVALID_CHUNKING_INPUT',
    );
  }

  if (normalized.length > MAX_CHUNKING_INPUT_LENGTH) {
    throw new ChunkingServiceError(
      `Input text exceeds maximum length of ${MAX_CHUNKING_INPUT_LENGTH} characters.`,
      400,
      'CHUNKING_LIMIT_EXCEEDED',
    );
  }

  const { chunkSize, overlap } = validateChunkOptions(options);
  const totalLength = normalized.length;

  if (totalLength <= chunkSize) {
    return [
      {
        id: 1,
        text: normalized,
        startIndex: 0,
        endIndex: totalLength,
        characterCount: totalLength,
      },
    ];
  }

  // step is guaranteed >= 1 because overlap < chunkSize.
  const step = chunkSize - overlap;
  const estimatedChunks = 1 + Math.ceil((totalLength - chunkSize) / step);
  if (estimatedChunks > MAX_CHUNK_COUNT) {
    throw new ChunkingServiceError(
      `Chunking would produce ${estimatedChunks} chunks, exceeding the limit of ${MAX_CHUNK_COUNT}. Increase "chunkSize" or reduce input size.`,
      400,
      'CHUNKING_LIMIT_EXCEEDED',
    );
  }

  const chunks: TextChunk[] = [];
  let startIndex = 0;

  while (startIndex < totalLength) {
    const endIndex = Math.min(startIndex + chunkSize, totalLength);
    const slice = normalized.slice(startIndex, endIndex);

    if (slice.length > 0) {
      chunks.push({
        id: chunks.length + 1,
        text: slice,
        startIndex,
        endIndex,
        characterCount: slice.length,
      });
    }

    // Stop once we reach the end so we never emit a redundant trailing subset chunk.
    if (endIndex >= totalLength) {
      break;
    }

    startIndex += step;
  }

  return chunks;
}

