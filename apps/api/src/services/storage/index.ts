import { constants, promises as fs } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import type { AppConfig } from '../../config';
import { validateKey } from './key';
import { createLinkSigner, type LinkSigner } from './links';
import { createS3Storage } from './s3';

export interface FileStorage {
  init(): Promise<void>; // beim Start des Servers
  save(key: string, sourcePath: string): Promise<void>; // uebernimmt die Temp-Datei
  openRead(key: string): Promise<NodeJS.ReadableStream>;
  remove(key: string): Promise<void>; // fehlende Datei ist kein Fehler
  createDownloadUrl(key: string, fileName: string, expiresInSeconds: number): Promise<string>;
}

export interface Download {
  size: number;
  stream: Readable;
}

// Nur das Dateisystem braucht eine eigene Route der API fuer seine Links
export interface LocalStorage extends FileStorage {
  verifyDownload: LinkSigner['verify'];
  openDownload(key: string): Promise<Download | undefined>; // undefined: Datei fehlt
}

export function isLocalStorage(storage: FileStorage): storage is LocalStorage {
  return 'openDownload' in storage;
}

export function createStorage(config: AppConfig): FileStorage {
  return config.storage.driver === 's3'
    ? createS3Storage(config.storage.s3)
    : createFileSystemStorage(config.uploadDir, createLinkSigner(config.apiUrl, config.authSecret));
}

function getTargetPath(rootDir: string, key: string): string {
  const resolvedRoot = resolve(rootDir);
  const targetPath = resolve(resolvedRoot, key);
  if (!targetPath.startsWith(resolvedRoot + sep)) {
    throw new Error('Ungültiger Dateipfad.');
  }
  return targetPath;
}

function getErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
  }
  return undefined;
}

export function createFileSystemStorage(rootDir: string, signer?: LinkSigner): LocalStorage {
  return {
    async init(): Promise<void> {
      await fs.mkdir(resolve(rootDir), { recursive: true });
    },

    async createDownloadUrl(key, fileName, expiresInSeconds): Promise<string> {
      validateKey(key);
      if (!signer) {
        throw new Error('Für Download-Links fehlt die Signatur-Konfiguration.');
      }
      return signer.createUrl(key, fileName, expiresInSeconds);
    },

    verifyDownload(key, expires, name, signature) {
      return signer?.verify(key, expires, name, signature);
    },

    async openDownload(key: string): Promise<Download | undefined> {
      validateKey(key);
      const targetPath = getTargetPath(rootDir, key);

      let handle;
      try {
        handle = await fs.open(targetPath, 'r');
      } catch (error: unknown) {
        if (getErrorCode(error) === 'ENOENT') return undefined;
        throw error;
      }
      try {
        const { size } = await handle.stat();
        // Der Stream schliesst das Handle am Ende und beim Abbruch
        return { size, stream: handle.createReadStream() };
      } catch (error: unknown) {
        await handle.close();
        throw error;
      }
    },

    async save(key: string, sourcePath: string): Promise<void> {
      validateKey(key);
      const targetPath = getTargetPath(rootDir, key);

      await fs.mkdir(join(targetPath, '..'), { recursive: true });

      try {
        await fs.link(sourcePath, targetPath);
      } catch (error: unknown) {
        const code = getErrorCode(error);
        if (
          code === 'EXDEV' ||
          code === 'EPERM' ||
          code === 'ENOTSUP' ||
          code === 'ENOSYS'
        ) {
          // Dateisysteme ohne harte Links: exklusiv kopieren.
          try {
            await fs.copyFile(sourcePath, targetPath, constants.COPYFILE_EXCL);
          } catch (copyError: unknown) {
            // Halbe Zieldatei entfernen, aber nie eine, die schon vorher da war
            if (getErrorCode(copyError) !== 'EEXIST') {
              await fs.rm(targetPath, { force: true });
            }
            throw copyError;
          }
        } else {
          throw error;
        }
      }

      await fs.unlink(sourcePath);
    },

    async openRead(key: string): Promise<NodeJS.ReadableStream> {
      validateKey(key);
      const targetPath = getTargetPath(rootDir, key);

      const handle = await fs.open(targetPath, 'r');
      return handle.createReadStream();
    },

    async remove(key: string): Promise<void> {
      validateKey(key);
      const targetPath = getTargetPath(rootDir, key);

      await fs.rm(targetPath, { force: true });
    },
  };
}
