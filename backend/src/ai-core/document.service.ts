import path from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import {
  MAX_CHUNKING_INPUT_LENGTH,
  type TextChunk,
  chunkText,
} from './chunking.service.js';
import { countWords } from './summarizer.service.js';

export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_PDF_PAGES = 100;
export const MAX_EXTRACTED_TEXT_LENGTH = MAX_CHUNKING_INPUT_LENGTH;

export type SupportedFileType = 'pdf' | 'txt';

export type DocumentErrorCode =
  | 'EMPTY_DOCUMENT'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_FILE_TYPE'
  | 'CORRUPTED_DOCUMENT'
  | 'OCR_NOT_SUPPORTED'
  | 'DOCUMENT_LIMIT_EXCEEDED';

/**
 * Framework-agnostic error raised during document validation or text extraction.
 */
export class DocumentServiceError extends Error {
  readonly statusCode: number;
  readonly code: DocumentErrorCode;

  constructor(message: string, statusCode: number, code: DocumentErrorCode) {
    super(message);
    this.name = 'DocumentServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface DocumentInput {
  buffer: Buffer;
  filename: string;
  mimeType?: string;
}

export interface ProcessDocumentOptions {
  chunkSize?: number;
  overlap?: number;
}

export interface ProcessedDocument {
  filename: string;
  fileType: SupportedFileType;
  fileSize: number;
  pageCount: number | null;
  text: string;
  characterCount: number;
  wordCount: number;
  chunkCount: number;
  chunks: TextChunk[];
}

const PDF_MAGIC_BYTES = Buffer.from('%PDF-');
const ALLOWED_PDF_MIME_TYPES = new Set(['application/pdf']);
const ALLOWED_TXT_MIME_TYPES = new Set(['text/plain']);

function sanitizeFilename(rawFilename: string): string {
  const base = path.basename(rawFilename || 'document').trim();
  return base || 'document';
}

function normalizeMimeType(mimeType?: string): string {
  if (!mimeType) {
    return '';
  }
  return mimeType.split(';')[0].trim().toLowerCase();
}

function resolveFileType(
  filename: string,
  mimeType?: string,
): SupportedFileType {
  const ext = path.extname(filename).toLowerCase();
  const normalizedMime = normalizeMimeType(mimeType);

  if (ext === '.pdf') {
    if (normalizedMime && !ALLOWED_PDF_MIME_TYPES.has(normalizedMime)) {
      throw new DocumentServiceError(
        'File extension (.pdf) does not match the declared MIME type.',
        400,
        'UNSUPPORTED_FILE_TYPE',
      );
    }
    return 'pdf';
  }

  if (ext === '.txt') {
    if (normalizedMime && !ALLOWED_TXT_MIME_TYPES.has(normalizedMime)) {
      throw new DocumentServiceError(
        'File extension (.txt) does not match the declared MIME type.',
        400,
        'UNSUPPORTED_FILE_TYPE',
      );
    }
    return 'txt';
  }

  throw new DocumentServiceError(
    'Unsupported file type. Only PDF (.pdf) and UTF-8 TXT (.txt) files are supported.',
    400,
    'UNSUPPORTED_FILE_TYPE',
  );
}

/**
 * Conservatively cleans extracted document text while preserving paragraph
 * breaks, punctuation, names, and numbers.
 */
export function cleanExtractedText(rawText: string): string {
  const withoutBom = rawText.replace(/^\uFEFF/, '');
  const normalizedNewlines = withoutBom.replace(/\r\n?/g, '\n');

  // Remove NUL and non-printable control characters except newline and tab.
  const printableOnly = normalizedNewlines.replace(
    /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g,
    '',
  );

  const cleanedLines = printableOnly
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());

  return cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTxtContent(buffer: Buffer): string {
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new DocumentServiceError(
      'TXT file is not valid UTF-8 text.',
      400,
      'CORRUPTED_DOCUMENT',
    );
  }

  // Reject binary payloads disguised as .txt (NUL bytes or control chars).
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(decoded)) {
    throw new DocumentServiceError(
      'TXT file contains binary or non-text control characters.',
      400,
      'CORRUPTED_DOCUMENT',
    );
  }

  return decoded;
}

async function extractPdfContent(buffer: Buffer): Promise<{
  rawText: string;
  pageCount: number;
}> {
  // Check the PDF header signature inside the first 1024 bytes per PDF spec.
  const headerSlice = buffer.subarray(0, Math.min(buffer.length, 1024));
  if (!headerSlice.includes(PDF_MAGIC_BYTES)) {
    throw new DocumentServiceError(
      'Invalid PDF file signature. The file does not appear to be a valid PDF.',
      400,
      'CORRUPTED_DOCUMENT',
    );
  }

  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    pdf = await getDocumentProxy(new Uint8Array(buffer));

    if (!Number.isInteger(pdf.numPages) || pdf.numPages <= 0) {
      throw new DocumentServiceError(
        'PDF document contains no readable pages.',
        400,
        'CORRUPTED_DOCUMENT',
      );
    }

    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new DocumentServiceError(
        `PDF exceeds maximum allowed limit of ${MAX_PDF_PAGES} pages.`,
        400,
        'DOCUMENT_LIMIT_EXCEEDED',
      );
    }

    const { totalPages, text } = await extractText(pdf, { mergePages: true });
    return {
      rawText: text,
      pageCount: totalPages,
    };
  } catch (error) {
    if (error instanceof DocumentServiceError) {
      throw error;
    }

    throw new DocumentServiceError(
      'Failed to parse PDF document. The file may be corrupted or encrypted.',
      400,
      'CORRUPTED_DOCUMENT',
    );
  } finally {
    if (pdf) {
      await pdf.cleanup().catch(() => {});
      await pdf.loadingTask?.destroy().catch(() => {});
    }
  }
}

/**
 * Extracts, cleans, measures, and chunks text from a PDF or UTF-8 TXT Buffer.
 * Completely independent of Express so workflow modules can call it directly.
 */
export async function processDocument(
  input: DocumentInput,
  options: ProcessDocumentOptions = {},
): Promise<ProcessedDocument> {
  if (!input || !Buffer.isBuffer(input.buffer)) {
    throw new DocumentServiceError(
      'A valid file buffer is required.',
      400,
      'EMPTY_DOCUMENT',
    );
  }

  const filename = sanitizeFilename(input.filename);
  const fileSize = input.buffer.length;

  if (fileSize === 0) {
    throw new DocumentServiceError(
      'Uploaded document is empty.',
      400,
      'EMPTY_DOCUMENT',
    );
  }

  if (fileSize > MAX_FILE_SIZE_BYTES) {
    throw new DocumentServiceError(
      `File exceeds maximum allowed size of ${MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB.`,
      413,
      'FILE_TOO_LARGE',
    );
  }

  const fileType = resolveFileType(filename, input.mimeType);

  let rawText: string;
  let pageCount: number | null = null;

  if (fileType === 'pdf') {
    const pdfResult = await extractPdfContent(input.buffer);
    rawText = pdfResult.rawText;
    pageCount = pdfResult.pageCount;
  } else {
    rawText = extractTxtContent(input.buffer);
  }

  const cleanedText = cleanExtractedText(rawText);
  if (!cleanedText) {
    if (fileType === 'pdf') {
      throw new DocumentServiceError(
        'PDF contains no extractable text. Scanned PDFs require OCR, which is not supported yet.',
        422,
        'OCR_NOT_SUPPORTED',
      );
    }

    throw new DocumentServiceError(
      'TXT document contains no readable text.',
      400,
      'EMPTY_DOCUMENT',
    );
  }

  if (cleanedText.length > MAX_EXTRACTED_TEXT_LENGTH) {
    throw new DocumentServiceError(
      `Extracted text exceeds maximum limit of ${MAX_EXTRACTED_TEXT_LENGTH} characters.`,
      400,
      'DOCUMENT_LIMIT_EXCEEDED',
    );
  }

  const chunks = chunkText(cleanedText, {
    chunkSize: options.chunkSize,
    overlap: options.overlap,
  });

  return {
    filename,
    fileType,
    fileSize,
    pageCount,
    text: cleanedText,
    characterCount: cleanedText.length,
    wordCount: countWords(cleanedText),
    chunkCount: chunks.length,
    chunks,
  };
}
