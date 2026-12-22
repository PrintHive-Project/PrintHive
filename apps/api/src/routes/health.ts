import { Router } from 'express';
import { pool } from '../db/client';
import { HttpError, asyncHandler, sendData } from '../http';

export const healthRouter = Router();

healthRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    try {
      await pool.query('select 1');
    } catch (error) {
      console.error('Health-Check: Datenbank nicht erreichbar:', error);
      throw new HttpError(503, 'DATABASE_UNAVAILABLE', 'Die Datenbank ist nicht erreichbar.');
    }
    sendData(res, { status: 'healthy', timestamp: new Date().toISOString() });
  })
);
