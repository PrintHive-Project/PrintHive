import { Router, Request, Response } from 'express';
import { ApiResponse } from '@printhive/shared-types';

export const healthRouter = Router();

healthRouter.get('/health', (_req: Request, res: Response) => {
  const response: ApiResponse<{ status: string; timestamp: string }> = {
    success: true,
    data: {
      status: 'healthy',
      timestamp: new Date().toISOString(),
    },
  };
  res.json(response);
});
