import { constants, promises as fs } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const KEY_REGEX = /^[a-z0-9-]+\.(stl|obj)$/;

export interface FileStorage {
  save(key: string, sourcePath: string): Promise<void>; // uebernimmt die Temp-Datei
  openRead(key: string): Promise<NodeJS.ReadableStream>;
  remove(key: string): Promise<void>; // fehlende Datei ist kein Fehler
}

function validateKey(key: string): void {
  if (!KEY_REGEX.test(key)) {
    throw new Error('Ungültiger Dateischlüssel.');
  }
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

export function createFileSystemStorage(rootDir: string): FileStorage {
  return {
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
