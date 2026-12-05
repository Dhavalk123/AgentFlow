import { Router, type Request, type Response } from 'express';
import {
  PromptServiceError,
  listPromptTemplates,
  renderPrompt,
} from '../ai-core/prompt.service.js';

const promptsRouter = Router();

interface RenderRequestBody {
  templateId?: unknown;
  params?: unknown;
}

promptsRouter.get('/templates', (_req: Request, res: Response) => {
  res.status(200).json({
    templates: listPromptTemplates(),
  });
});

promptsRouter.post('/render', (req: Request, res: Response) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({
      error: 'Request body must be a JSON object.',
      code: 'INVALID_PARAMETERS',
    });
    return;
  }

  const { templateId, params } = req.body as RenderRequestBody;

  if (typeof templateId !== 'string' || !templateId.trim()) {
    res.status(400).json({
      error: 'A non-empty string "templateId" is required.',
      code: 'INVALID_PARAMETERS',
    });
    return;
  }

  try {
    const normalizedId = templateId.trim();
    const rendered = renderPrompt(normalizedId, params);

    res.status(200).json({
      templateId: normalizedId,
      prompt: rendered.prompt,
      ...(rendered.systemInstruction !== undefined
        ? { systemInstruction: rendered.systemInstruction }
        : {}),
    });
  } catch (error) {
    if (error instanceof PromptServiceError) {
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

export default promptsRouter;

