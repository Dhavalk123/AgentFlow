import { Router, type Request, type Response } from 'express';
import { LLMServiceError } from '../ai-core/llm.service.js';
import { PromptServiceError } from '../ai-core/prompt.service.js';
import type { SummarizationParams } from '../ai-core/prompts/types.js';
import { summarizeText } from '../ai-core/summarizer.service.js';

const summarizeRouter = Router();

summarizeRouter.post('/', async (req: Request, res: Response) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({
      error: 'Request body must be a JSON object.',
      code: 'INVALID_PARAMETERS',
    });
    return;
  }

  try {
    const result = await summarizeText(req.body as SummarizationParams);
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof PromptServiceError || error instanceof LLMServiceError) {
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

export default summarizeRouter;

