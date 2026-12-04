import { Router, type Request, type Response } from 'express';
import {
  LLMServiceError,
  MAX_PROMPT_LENGTH,
  MAX_SYSTEM_INSTRUCTION_LENGTH,
  generateAIResponse,
} from '../ai-core/llm.service.js';

const llmRouter = Router();

interface GenerateRequestBody {
  prompt?: unknown;
  systemInstruction?: unknown;
}

llmRouter.post('/generate', async (req: Request, res: Response) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({
      error: 'Request body must be a JSON object.',
      code: 'INVALID_INPUT',
    });
    return;
  }

  const { prompt, systemInstruction } = req.body as GenerateRequestBody;

  if (typeof prompt !== 'string' || !prompt.trim()) {
    res.status(400).json({
      error: 'A non-empty string "prompt" is required.',
      code: 'INVALID_INPUT',
    });
    return;
  }

  if (prompt.trim().length > MAX_PROMPT_LENGTH) {
    res.status(400).json({
      error: `Prompt exceeds maximum length of ${MAX_PROMPT_LENGTH} characters.`,
      code: 'INVALID_INPUT',
    });
    return;
  }

  if (systemInstruction !== undefined) {
    if (typeof systemInstruction !== 'string') {
      res.status(400).json({
        error: '"systemInstruction" must be a string when provided.',
        code: 'INVALID_INPUT',
      });
      return;
    }

    if (systemInstruction.trim().length > MAX_SYSTEM_INSTRUCTION_LENGTH) {
      res.status(400).json({
        error: `System instruction exceeds maximum length of ${MAX_SYSTEM_INSTRUCTION_LENGTH} characters.`,
        code: 'INVALID_INPUT',
      });
      return;
    }
  }

  try {
    const result = await generateAIResponse(prompt, systemInstruction);
    res.status(200).json({
      text: result.text,
      model: result.model,
    });
  } catch (error) {
    if (error instanceof LLMServiceError) {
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

export default llmRouter;

