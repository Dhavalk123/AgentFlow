import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import documentsRouter from './routes/documents.js';
import extractRouter from './routes/extract.js';
import healthRouter from './routes/health.js';
import llmRouter from './routes/llm.js';
import promptsRouter from './routes/prompts.js';
import summarizeRouter from './routes/summarize.js';

const app = express();

app.use(
  cors({
    origin: env.corsOrigin,
  }),
);
app.use(express.json());

// Return clean JSON when a client sends malformed JSON.
app.use(
  (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        error: 'Invalid JSON payload.',
        code: 'INVALID_JSON',
      });
      return;
    }
    next(err);
  },
);

app.use('/api/health', healthRouter);
app.use('/api/llm', llmRouter);
app.use('/api/prompts', promptsRouter);
app.use('/api/summarize', summarizeRouter);
app.use('/api/extract', extractRouter);
app.use('/api/documents', documentsRouter);

app.listen(env.port, () => {
  console.log(`AgentFlow backend listening on http://localhost:${env.port}`);
});
