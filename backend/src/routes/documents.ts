import { Router, type Request, type Response } from 'express';
import {
  ChunkingServiceError,
  chunkText,
} from '../ai-core/chunking.service.js';
import {
  DocumentServiceError,
  processDocument,
} from '../ai-core/document.service.js';
import { uploadSingleDocument } from '../middleware/upload.js';

const documentsRouter = Router();

const ALLOWED_CHUNK_KEYS = new Set(['text', 'chunkSize', 'overlap']);

function parseMultipartInteger(
  rawValue: unknown,
  fieldName: string,
): number | undefined {
  if (rawValue === undefined || rawValue === '') {
    return undefined;
  }

  if (typeof rawValue === 'number') {
    return rawValue;
  }

  if (typeof rawValue !== 'string') {
    throw new ChunkingServiceError(
      `Parameter "${fieldName}" must be an integer.`,
      400,
      'INVALID_CHUNK_OPTIONS',
    );
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    return undefined;
  }

  if (!/^-?\d+$/.test(trimmed)) {
    throw new ChunkingServiceError(
      `Parameter "${fieldName}" must be an integer.`,
      400,
      'INVALID_CHUNK_OPTIONS',
    );
  }

  return Number(trimmed);
}

function handleDocumentRouteError(error: unknown, res: Response): void {
  if (
    error instanceof DocumentServiceError ||
    error instanceof ChunkingServiceError
  ) {
    res.status(error.statusCode).json({
      error: error.message,
      code: error.code,
    });
    return;
  }

  res.status(500).json({
    error: 'An unexpected server error occurred.',
    code: 'INTERNAL_ERROR',
  });
}

documentsRouter.post(
  '/process',
  uploadSingleDocument,
  async (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({
        error: 'No file uploaded. Attach a PDF or TXT file in the "file" field.',
        code: 'MISSING_FILE',
      });
      return;
    }

    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const chunkSize = parseMultipartInteger(body.chunkSize, 'chunkSize');
      const overlap = parseMultipartInteger(body.overlap, 'overlap');

      const result = await processDocument(
        {
          buffer: req.file.buffer,
          filename: req.file.originalname,
          mimeType: req.file.mimetype,
        },
        { chunkSize, overlap },
      );

      res.status(200).json(result);
    } catch (error) {
      handleDocumentRouteError(error, res);
    }
  },
);

documentsRouter.post('/chunk', (req: Request, res: Response) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({
      error: 'Request body must be a JSON object.',
      code: 'INVALID_CHUNKING_INPUT',
    });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const unknownKeys = Object.keys(body).filter(
    (key) => !ALLOWED_CHUNK_KEYS.has(key),
  );
  if (unknownKeys.length > 0) {
    res.status(400).json({
      error: `Unsupported parameter(s): ${unknownKeys.join(', ')}.`,
      code: 'INVALID_CHUNKING_INPUT',
    });
    return;
  }

  try {
    const chunks = chunkText(body.text as string, {
      chunkSize: body.chunkSize as number | undefined,
      overlap: body.overlap as number | undefined,
    });

    const characterCount =
      chunks.length > 0 ? chunks[chunks.length - 1].endIndex : 0;

    res.status(200).json({
      characterCount,
      chunkCount: chunks.length,
      chunks,
    });
  } catch (error) {
    handleDocumentRouteError(error, res);
  }
});

export default documentsRouter;

