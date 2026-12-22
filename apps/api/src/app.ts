import express, { type Express, type RequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { toNodeHandler } from 'better-auth/node';
import { auth } from './auth/auth';
import { config } from './config';
import { HttpError, asyncHandler, errorHandler, notFoundHandler, sendError } from './http';
import { healthRouter } from './routes/health';
import { meRouter } from './routes/me';
import { createFilesRouter } from './routes/files';
import { createOrdersRouter } from './routes/orders';
import { operatorRouter } from './routes/operator';
import { adminRouter } from './routes/admin';
import { createStorage, type FileStorage } from './services/storage';

export interface AppOptions {
  // Nur fuer Tests gedacht: kleinere Grenzen
  signInLimit?: number;
  signUpLimit?: number;
  uploadLimit?: number;
  maxUploadBytes?: number;
  minFreeDiskBytes?: number;
  // index.ts reicht den bereits gestarteten Speicher herein
  storage?: FileStorage;
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const checkOrigin: RequestHandler = (req, _res, next) => {
  const origin = req.get('origin');
  if (
    WRITE_METHODS.has(req.method) &&
    origin !== undefined &&
    origin !== config.apiUrl &&
    !config.webOrigins.includes(origin)
  ) {
    next(new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'Diese Herkunft ist nicht erlaubt.'));
    return;
  }
  next();
};

// Nur diese Better-Auth-Routen braucht die Anwendung, alle anderen gibt es nicht
const AUTH_ROUTES = new Set([
  '/ok',
  '/sign-up/email',
  '/sign-in/email',
  '/sign-out',
  '/get-session',
  '/update-user',
  '/change-password',
  '/list-sessions',
  '/revoke-other-sessions',
]);

// Better-Auth baut aus Host, Protokoll und Pfad eine neue URL. Damit es genau den Pfad
// sieht, den auch das Rate-Limit sieht: Pfad muss normalisiert sein, Rest kommt aus der config.
const canonicalAuthRequest: RequestHandler = (req, _res, next) => {
  const api = new URL(config.apiUrl);
  const rawPath = req.originalUrl.split('?')[0];
  // Ein absolutes Request-Target laesst sich nicht anhaengen und wirft
  let path: string | undefined;
  try {
    path = new URL(api.origin + req.originalUrl).pathname;
  } catch {
    path = undefined;
  }
  if (path !== rawPath || !AUTH_ROUTES.has(req.path)) {
    next(new HttpError(404, 'NOT_FOUND', 'Diese Adresse gibt es nicht.'));
    return;
  }
  req.headers.host = api.host;
  req.headers['x-forwarded-proto'] = api.protocol.slice(0, -1);
  next();
};

const AUTH_BODY_LIMIT = 100 * 1024;

// Better-Auth liest den Body ohne Grenze, deshalb vorher pruefen
const limitAuthBody: RequestHandler = (req, _res, next) => {
  const length = req.headers['content-length'];
  if (length !== undefined && Number(length) > AUTH_BODY_LIMIT) {
    next(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Die Anfrage ist zu groß.'));
    return;
  }
  if (WRITE_METHODS.has(req.method) && length === undefined && req.headers['transfer-encoding']) {
    next(new HttpError(411, 'LENGTH_REQUIRED', 'Die Anfrage braucht eine Längenangabe.'));
    return;
  }
  next();
};

function authLimiter(limit: number, skipSuccessfulRequests: boolean): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    skipSuccessfulRequests,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => {
      sendError(req, res, 429, 'RATE_LIMITED', 'Zu viele Versuche. Bitte warte 15 Minuten.');
    },
  });
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const storage = options.storage ?? createStorage(config);

  app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(cors({ origin: config.webOrigins, credentials: true }));
  app.use(checkOrigin);

  app.use('/api/v1/auth', canonicalAuthRequest);

  // Pro IP: eine Schulklasse teilt sich eine Adresse
  app.use('/api/v1/auth/sign-in', authLimiter(options.signInLimit ?? 50, true));
  app.use('/api/v1/auth/sign-up', authLimiter(options.signUpLimit ?? 50, false));

  // Sonst laesst sich mit einer gestohlenen Sitzung das alte Passwort raten
  app.use('/api/v1/auth/change-password', authLimiter(options.signInLimit ?? 50, true));

  app.use('/api/v1/auth', limitAuthBody);

  // Better-Auth liest den Body selbst, deshalb vor express.json()
  app.all('/api/v1/auth/*', asyncHandler(toNodeHandler(auth)));
  app.use(express.json());

  app.use('/api/v1', healthRouter);
  app.use('/api/v1', meRouter);
  app.use(
    '/api/v1',
    createOrdersRouter({
      storage,
      uploadLimit: options.uploadLimit ?? 30,
      maxUploadBytes: options.maxUploadBytes ?? config.maxUploadBytes,
      minFreeDiskBytes: options.minFreeDiskBytes ?? config.minFreeDiskBytes,
    })
  );

  app.use('/api/v1', operatorRouter);
  app.use('/api/v1', adminRouter);
  app.use('/api/v1', createFilesRouter(storage));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
