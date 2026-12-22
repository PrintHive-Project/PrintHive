import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const MAX_AGE_MS = 60 * 60 * 1000;

// Nach einem Absturz bleiben Uploads liegen. Juengere koennen noch in Arbeit sein.
export async function removeStaleTempFiles(tempDir: string): Promise<void> {
  const names = await readdir(tempDir, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  );
  for (const entry of names) {
    if (!entry.isFile()) continue;
    const file = path.join(tempDir, entry.name);
    // Eine Datei, die sich nicht loeschen laesst, darf den Start nicht verhindern
    try {
      const { mtimeMs } = await stat(file);
      if (Date.now() - mtimeMs > MAX_AGE_MS) await rm(file);
    } catch (error) {
      console.error('Alte Temp-Datei bleibt liegen:', error);
    }
  }
}
