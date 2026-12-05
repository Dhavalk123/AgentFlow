import { Router, type Request, type Response } from 'express';
import {
  type ExtractDataParams,
  ExtractorServiceError,
  extractData,
} from '../ai-core/extractor.service.js';
import { LLMServiceError } from '../ai-core/llm.service.js';
import { PromptServiceError } from '../ai-core/prompt.service.js';

const extractRouter = Router();

extractRouter.post('/', async (req: Request, res: Response) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({
      error: 'Request body must be a JSON object.',
      code: 'INVALID_PARAMETERS',
    });
    return;
  }

  try {
    const result = await extractData(req.body as ExtractDataParams);
    res.status(200).json(result);
  } catch (error) {
    if (
      error instanceof PromptServiceError ||
      error instanceof ExtractorServiceError ||
      error instanceof LLMServiceError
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
});

export default extractRouter;

