import { finished } from 'node:stream';
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiResponse } from '@printhive/shared-types';
import { loggable } from './log';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly retryAfterSeconds?: number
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

// Antwortet sofort, schliesst aber erst, wenn der Rest der Anfrage gelesen ist. Sonst
// setzt Node bei "Connection: close" (z. B. hinter Nginx) die Verbindung zurueck und
// die Meldung kommt nie an. Die Dauer begrenzt server.requestTimeout.
export function sendError(
  req: Request,
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  if (req.complete) {
    res.status(status).json(errorBody(code, message, details));
    return;
  }
  const body = JSON.stringify(errorBody(code, message, details));
  res.status(status).set({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(body)),
  });
  res.write(body);
  finished(req, () => res.end());
  req.unpipe();
  req.resume();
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

// Der Client hat die Verbindung geschlossen, waehrend der Body noch kam
function isClientAbort(error: unknown, req: Request): boolean {
  return req.aborted && error instanceof Error && error.message === 'aborted';
}

export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  // Ohne Anmeldung ausloesbar: kein Log, und antworten geht nicht mehr
  if (isClientAbort(error, req)) return;
  if (res.headersSent) {
    next(error);
    return;
  }
  // Der Router wirft URIError bei kaputter Prozent-Kodierung im Pfad
  const known =
    error instanceof HttpError
      ? error
      : error instanceof URIError
        ? new HttpError(400, 'BAD_REQUEST', 'Die Anfrage ist ungültig.')
        : bodyParserError(error);
  if (known) {
    if (known.retryAfterSeconds) res.setHeader('Retry-After', String(known.retryAfterSeconds));
    sendError(req, res, known.status, known.code, known.message, known.details);
    return;
  }
  console.error('Unerwarteter Fehler:', loggable(error));
  sendError(req, res, 500, 'INTERNAL_ERROR', 'Es ist ein interner Fehler aufgetreten.');
};
