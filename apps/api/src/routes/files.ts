import { pipeline } from 'node:stream';
import { Router } from 'express';
import type { DownloadLinkDto } from '@printhive/shared-types';
import { requireAuth } from '../auth/middleware';
import { HttpError, asyncHandler, sendData } from '../http';
import { findDownload } from '../services/downloads';
import { isLocalStorage, type FileStorage } from '../services/storage';
import { DOWNLOAD_CONTENT_TYPE, contentDisposition } from '../services/storage/links';
import { currentUser } from './orders';

const LINK_SECONDS = 5 * 60;

export function createFilesRouter(storage: FileStorage): Router {
  const router = Router();

  router.get(
    '/orders/:id/download',
    requireAuth,
    asyncHandler(async (req, res) => {
      const file = await findDownload(currentUser(req), req.params.id);
      // Vor dem Signieren bestimmt, damit expiresAt nie spaeter als der Link liegt
      const expiresAt = new Date((Math.floor(Date.now() / 1000) + LINK_SECONDS) * 1000);
      const url = await storage.createDownloadUrl(file.fileKey, file.fileName, LINK_SECONDS);
      res.setHeader('Cache-Control', 'private, no-store');
      sendData<DownloadLinkDto>(res, { url, expiresAt: expiresAt.toISOString() });
    })
  );

  if (!isLocalStorage(storage)) return router;

  // Ohne Sitzung: die Signatur ist die Berechtigung
  router.get(
    '/files/:key',
    asyncHandler(async (req, res) => {
      const { expires, name, signature } = req.query;
      const fileName = storage.verifyDownload(req.params.key, expires, name, signature);
      if (fileName === undefined) {
        throw new HttpError(403, 'LINK_INVALID', 'Der Download-Link ist ungültig oder abgelaufen.');
      }
      const file = await storage.openDownload(req.params.key);
      if (!file) {
        throw new HttpError(404, 'FILE_NOT_FOUND', 'Die Datei ist nicht mehr vorhanden.');
      }
      if (res.destroyed) {
        file.stream.destroy();
        return;
      }
      res.setHeader('Content-Type', DOWNLOAD_CONTENT_TYPE);
      res.setHeader('Content-Length', file.size);
      res.setHeader('Content-Disposition', contentDisposition(fileName));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      // Das Frontend laeuft auf einem anderen Port
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      if (req.method === 'HEAD') {
        file.stream.destroy();
        res.end();
        return;
      }
      // pipeline schliesst die Datei auch dann, wenn der Client abbricht
      pipeline(file.stream, res, (error) => {
        if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
          console.error('Download abgebrochen:', error);
        }
      });
    })
  );

  return router;
}
