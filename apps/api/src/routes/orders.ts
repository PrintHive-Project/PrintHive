import { mkdir, rm, statfs } from 'node:fs/promises';
import path from 'node:path';
import { Router, type ErrorRequestHandler, type Request, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import type { OrderDetailDto, OrderDto } from '@printhive/shared-types';
import { requireAuth, requireRole, type AuthUser } from '../auth/middleware';
import { config } from '../config';
import { HttpError, asyncHandler, sendData, sendError } from '../http';
import { parseInput } from '../validation';
import { createOrder, getOrder, listOrders } from '../services/orders';
import { changeStatus, statusInput, submitInput, submitOrder } from '../services/orderStatus';
import type { FileStorage } from '../services/storage';

export interface OrdersOptions {
  storage: FileStorage;
  uploadLimit: number; // Uploads pro Benutzer und Stunde
  maxUploadBytes: number;
  minFreeDiskBytes: number;
}

interface UploadSlot {
  checking: boolean;
  take: () => void;
  free: () => void;
}

// Grenzen und Kopfzeilen von multipart, die nicht zur Datei zaehlen
const MULTIPART_OVERHEAD = 64 * 1024;
// Damit niemand allein die Prüf-Warteschlange füllt
const MAX_PARALLEL_UPLOADS = 3;
const MAX_NAME_LENGTH = 255;

export function currentUser(req: Request): AuthUser {
  if (!req.user) {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Bitte melde dich an.');
  }
  return req.user;
}

// Nur zur Anzeige: Basisname ohne Steuer- und Richtungszeichen, gekuerzt
export function displayName(originalName: string): string {
  const base = originalName.split(/[\\/]/).pop() ?? '';
  const clean = base.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '').normalize('NFC');
  const chars = Array.from(clean);
  if (chars.length <= MAX_NAME_LENGTH) return clean;
  const extension = Array.from(path.extname(clean)).slice(0, 10);
  return [...chars.slice(0, MAX_NAME_LENGTH - extension.length), ...extension].join('');
}

function tooLarge(): HttpError {
  return new HttpError(413, 'FILE_TOO_LARGE', 'Die Datei ist zu groß.');
}

// Alles ausser Server-Fehlern (Platte voll, Rechte) ist ein Fehler der Anfrage
function uploadError(error: unknown): unknown {
  if (error instanceof HttpError) return error;
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') return tooLarge();
    if (error.code === 'LIMIT_FILE_COUNT') {
      return new HttpError(400, 'TOO_MANY_FILES', 'Bitte nur eine Datei hochladen.');
    }
    if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      return new HttpError(
        400,
        'UNEXPECTED_FILE',
        'Bitte genau eine Datei im Feld "file" hochladen.'
      );
    }
  } else if (error instanceof Error && 'syscall' in error) {
    return error;
  }
  return new HttpError(400, 'INVALID_UPLOAD', 'Der Upload ist fehlerhaft.');
}

export function createOrdersRouter(options: OrdersOptions): Router {
  const router = Router();
  const { storage } = options;
  const tempDir = path.join(config.uploadDir, 'tmp');

  const receive = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, done) => {
        mkdir(tempDir, { recursive: true }).then(
          () => done(null, tempDir),
          (error: Error) => done(error, tempDir)
        );
      },
    }),
    // Browser senden Dateinamen als UTF-8
    defParamCharset: 'utf8',
    limits: { fileSize: options.maxUploadBytes, files: 1, fields: 0 },
    fileFilter: (_req, file, done) => {
      if (!/\.(stl|obj)$/i.test(displayName(file.originalname))) {
        done(new HttpError(415, 'UNSUPPORTED_FILE_TYPE', 'Nur STL- und OBJ-Dateien sind erlaubt.'));
        return;
      }
      done(null, true);
    },
  }).single('file');

  const uploadLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: options.uploadLimit,
    keyGenerator: (req) => currentUser(req).id,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => {
      sendError(req, res, 429, 'RATE_LIMITED', 'Zu viele Uploads. Bitte warte eine Stunde.');
    },
  });

  const receiveFile: RequestHandler = (req, res, next) => {
    if (Number(req.headers['content-length']) > options.maxUploadBytes + MULTIPART_OVERHEAD) {
      next(tooLarge());
      return;
    }
    // express.json() hat einen JSON-Body schon gelesen, die Anfrage bliebe sonst haengen
    if (!req.is('multipart/form-data')) {
      next(new HttpError(400, 'FILE_MISSING', 'Es wurde keine Datei hochgeladen.'));
      return;
    }
    // Schon abgebrochen: multer wuerde das nicht mehr merken und nicht aufraeumen
    if (req.aborted || req.destroyed) return;
    receive(req, res, (error: unknown) => {
      next(error ? uploadError(error) : undefined);
    });
  };

  const running = new Map<string, number>();
  const limitParallel: RequestHandler = (req, res, next) => {
    const userId = currentUser(req).id;
    if ((running.get(userId) ?? 0) >= MAX_PARALLEL_UPLOADS) {
      next(
        new HttpError(
          429,
          'RATE_LIMITED',
          'Du lädst schon mehrere Dateien hoch. Bitte warte, bis eine fertig ist.',
          undefined,
          30
        )
      );
      return;
    }
    let held = false;
    const slot: UploadSlot = {
      checking: false,
      take: () => {
        if (held) return;
        held = true;
        running.set(userId, (running.get(userId) ?? 0) + 1);
      },
      free: () => {
        if (!held) return;
        held = false;
        const rest = (running.get(userId) ?? 1) - 1;
        if (rest > 0) running.set(userId, rest);
        else running.delete(userId);
      },
    };
    slot.take();
    res.locals.uploadSlot = slot;
    // Nach Abbruch oder Fehler. Läuft die Prüfung schon, bleibt der Platz bis zu ihrem Ende
    res.once('close', () => {
      if (!slot.checking) slot.free();
    });
    next();
  };

  // Vor dem Empfang pruefen: auf dem Datentraeger laufen auch andere Dienste
  const requireFreeSpace: RequestHandler = asyncHandler(async (_req, _res, next) => {
    await mkdir(tempDir, { recursive: true });
    const { bavail, bsize } = await statfs(tempDir);
    if (bavail * bsize < options.minFreeDiskBytes) {
      throw new HttpError(507, 'STORAGE_FULL', 'Der Speicher ist voll. Bitte melde dich beim Betreiber.');
    }
    next();
  });

  router.post(
    '/orders/upload',
    requireAuth,
    limitParallel,
    uploadLimiter,
    requireFreeSpace,
    receiveFile,
    asyncHandler(async (req, res) => {
      const file = req.file;
      if (!file) {
        throw new HttpError(400, 'FILE_MISSING', 'Es wurde keine Datei hochgeladen.');
      }
      const slot = res.locals.uploadSlot as UploadSlot;
      slot.checking = true;
      // Falls die Verbindung schon zu war, zählt die Prüfung trotzdem
      slot.take();
      try {
        const order = await createOrder(storage, {
          userId: currentUser(req).id,
          tempPath: file.path,
          fileName: displayName(file.originalname),
          fileSizeBytes: file.size,
        });
        sendData<OrderDto>(res, order, 201);
      } finally {
        slot.free();
        await rm(file.path, { force: true });
      }
    }),
    // Frühe Absagen: close kommt erst, wenn der Client fertig gesendet hat
    ((error, _req, res, next) => {
      (res.locals.uploadSlot as UploadSlot | undefined)?.free();
      next(error);
    }) satisfies ErrorRequestHandler
  );

  router.get(
    '/orders',
    requireAuth,
    asyncHandler(async (req, res) => {
      sendData<OrderDto[]>(res, await listOrders(currentUser(req).id));
    })
  );

  router.get(
    '/orders/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      sendData<OrderDetailDto>(res, await getOrder(currentUser(req), req.params.id));
    })
  );

  router.post(
    '/orders/:id/submit',
    requireAuth,
    asyncHandler(async (req, res) => {
      const input = parseInput(submitInput, req.body);
      sendData<OrderDto>(res, await submitOrder(currentUser(req).id, req.params.id, input));
    })
  );

  router.patch(
    '/orders/:id/status',
    requireAuth,
    requireRole('operator', 'admin'),
    asyncHandler(async (req, res) => {
      const input = parseInput(statusInput, req.body);
      sendData<OrderDto>(res, await changeStatus(currentUser(req), req.params.id, input));
    })
  );

  return router;
}
