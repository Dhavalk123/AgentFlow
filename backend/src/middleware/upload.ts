import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import multer, { MulterError } from 'multer';
import {
  DocumentServiceError,
  MAX_FILE_SIZE_BYTES,
} from '../ai-core/document.service.js';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.txt']);
const ALLOWED_MIME_TYPES_BY_EXT: Record<string, Set<string>> = {
  '.pdf': new Set(['application/pdf']),
  '.txt': new Set(['text/plain']),
};

function normalizeMime(mimetype: string): string {
  return mimetype.split(';')[0].trim().toLowerCase();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, callback) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = normalizeMime(file.mimetype || '');

    if (!ALLOWED_EXTENSIONS.has(ext)) {
      callback(
        new DocumentServiceError(
          'Unsupported file extension. Only .pdf and .txt files are allowed.',
          400,
          'UNSUPPORTED_FILE_TYPE',
        ),
      );
      return;
    }

    const allowedMimes = ALLOWED_MIME_TYPES_BY_EXT[ext];
    if (mime && !allowedMimes.has(mime)) {
      callback(
        new DocumentServiceError(
          `Unsupported MIME type "${mime}" for ${ext} file.`,
          400,
          'UNSUPPORTED_FILE_TYPE',
        ),
      );
      return;
    }

    callback(null, true);
  },
});

const singleFileMiddleware = upload.single('file');

/**
 * Handles single-file multipart/form-data uploads in memory (max 5 MB, field "file")
 * and converts Multer/upload errors into consistent JSON API responses.
 */
export function uploadSingleDocument(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  singleFileMiddleware(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }

    if (err instanceof DocumentServiceError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
      });
      return;
    }

    if (err instanceof MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: `Uploaded file exceeds the ${MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB size limit.`,
          code: 'FILE_TOO_LARGE',
        });
        return;
      }

      if (err.code === 'LIMIT_FILE_COUNT') {
        res.status(400).json({
          error: 'Only one file can be uploaded per request.',
          code: 'INVALID_UPLOAD',
        });
        return;
      }

      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        res.status(400).json({
          error: 'Unexpected file field. Upload a single file using the "file" field.',
          code: 'INVALID_UPLOAD',
        });
        return;
      }

      res.status(400).json({
        error: 'Invalid multipart upload request.',
        code: 'INVALID_UPLOAD',
      });
      return;
    }

    res.status(400).json({
      error: 'Failed to process multipart upload.',
      code: 'INVALID_UPLOAD',
    });
  });
}

