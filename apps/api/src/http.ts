import { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiResponse } from '@printhive/shared-types';

/** Fehler mit HTTP-Status und Code, der als ApiResponse an den Client geht */
export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

/** Express 4 fängt Fehler aus async-Handlern nicht selbst ab */
export const asyncHandler =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function sendData<T>(res: Response, data: T, status = 200): void {
  const body: ApiResponse<T> = { success: true, data };
  res.status(status).json(body);
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof HttpError) {
    const body: ApiResponse<never> = { success: false, error: { code: err.code, message: err.message } };
    res.status(err.status).json(body);
    return;
  }
  // Ungültiges JSON im Request-Body
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ success: false, error: { code: 'INVALID_JSON', message: 'Ungültige Anfrage.' } });
    return;
  }
  console.error(err);
  res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Interner Serverfehler.' } });
}
