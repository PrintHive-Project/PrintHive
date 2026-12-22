import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiResponse } from '@printhive/shared-types';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

// Express 4 faengt abgelehnte Promises nicht selbst ab
export function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
): RequestHandler {
  return (req, res, next) => {
    handler(req, res, next).catch(next);
  };
}

export function sendData<T>(res: Response, data: T, status = 200): void {
  const body: ApiResponse<T> = { success: true, data };
  res.status(status).json(body);
}

export function errorBody(code: string, message: string, details?: unknown): ApiResponse<never> {
  return { success: false, error: { code, message, details } };
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, 'NOT_FOUND', 'Diese Adresse gibt es nicht.'));
};

// Fehler von body-parser tragen status und type
function bodyParserError(error: unknown): HttpError | undefined {
  if (typeof error !== 'object' || error === null || !('type' in error) || !('status' in error)) {
    return undefined;
  }
  const { type, status } = error;
  if (typeof status !== 'number' || status < 400 || status >= 500) {
    return undefined;
  }
  if (type === 'entity.parse.failed') {
    return new HttpError(400, 'INVALID_JSON', 'Die Anfrage enthält kein gültiges JSON.');
  }
  if (type === 'entity.too.large') {
    return new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Die Anfrage ist zu groß.');
  }
  return new HttpError(status, 'BAD_REQUEST', 'Die Anfrage ist ungültig.');
}

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const known = error instanceof HttpError ? error : bodyParserError(error);
  if (known) {
    res.status(known.status).json(errorBody(known.code, known.message, known.details));
    return;
  }
  console.error('Unerwarteter Fehler:', error);
  res.status(500).json(errorBody('INTERNAL_ERROR', 'Es ist ein interner Fehler aufgetreten.'));
};
