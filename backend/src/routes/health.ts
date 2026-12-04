import { Router, type Request, type Response } from 'express';

const healthRouter = Router();

healthRouter.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    message: 'AgentFlow backend is running',
    timestamp: new Date().toISOString(),
  });
});

export default healthRouter;

