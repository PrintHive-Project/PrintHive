import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promises } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFileSystemStorage } from '../../src/services/storage';

// Liest einen ReadableStream vollstaendig als Buffer ein
async function readStreamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  return Buffer.concat(chunks);
}

describe('createFileSystemStorage', () => {
  let tempDir = '';

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'printhive-storage-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('verschiebt Quelle, liest Inhalt ueber openRead und legt verschachtelten Ordner an', async () => {
    const rootDir = path.join(tempDir, 'nested', 'deep', 'models');
    const sourcePath = path.join(tempDir, 'upload.stl');
    const payload = Buffer.from('solid demo\nendsolid demo\n', 'utf8');
    await fs.writeFile(sourcePath, payload);

    const storage = createFileSystemStorage(rootDir);
    await storage.save('model-01.stl', sourcePath);

    // Quelle wurde verschoben und existiert nicht mehr am Ursprungsort
    await expect(fs.access(sourcePath)).rejects.toThrow();

    const stream = await storage.openRead('model-01.stl');
    const stored = await readStreamToBuffer(stream);
    expect(stored.equals(payload)).toBe(true);
  });

  it('lehnt zweites save auf denselben Schluessel ab und bewahrt alten Inhalt sowie neue Quelle', async () => {
    const rootDir = path.join(tempDir, 'store');
    const storage = createFileSystemStorage(rootDir);

    const firstSource = path.join(tempDir, 'first.stl');
    const secondSource = path.join(tempDir, 'second.stl');
    await fs.writeFile(firstSource, Buffer.from('alter-inhalt', 'utf8'));
    await fs.writeFile(secondSource, Buffer.from('neuer-inhalt', 'utf8'));

    await storage.save('same-key.stl', firstSource);
    await expect(storage.save('same-key.stl', secondSource)).rejects.toThrow();

    const stored = await readStreamToBuffer(await storage.openRead('same-key.stl'));
    expect(stored.toString('utf8')).toBe('alter-inhalt');

    const remainingSource = await fs.readFile(secondSource, 'utf8');
    expect(remainingSource).toBe('neuer-inhalt');
  });

  it('erlaubt bei zwei gleichzeitigen save auf denselben Schluessel genau eines', async () => {
    const rootDir = path.join(tempDir, 'store');
    const storage = createFileSystemStorage(rootDir);

    const sourceA = path.join(tempDir, 'a.stl');
    const sourceB = path.join(tempDir, 'b.stl');
    await fs.writeFile(sourceA, Buffer.from('inhalt-a', 'utf8'));
    await fs.writeFile(sourceB, Buffer.from('inhalt-b', 'utf8'));

    const results = await Promise.allSettled([
      storage.save('race-key.stl', sourceA),
      storage.save('race-key.stl', sourceB),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const stored = await readStreamToBuffer(await storage.openRead('race-key.stl'));
    expect(['inhalt-a', 'inhalt-b']).toContain(stored.toString('utf8'));
  });

  it('loescht Datei per remove und ignoriert zweites remove', async () => {
    const rootDir = path.join(tempDir, 'store');
    const storage = createFileSystemStorage(rootDir);

    const sourcePath = path.join(tempDir, 'to-delete.stl');
    await fs.writeFile(sourcePath, Buffer.from('wird-geloescht', 'utf8'));
    await storage.save('delete-me.stl', sourcePath);

    await storage.remove('delete-me.stl');
    await expect(storage.openRead('delete-me.stl')).rejects.toThrow();

    // Zweites remove auf nicht mehr vorhandene Datei darf keinen Fehler werfen
    await expect(storage.remove('delete-me.stl')).resolves.toBeUndefined();
  });

  it('lehnt openRead einer fehlenden Datei ab', async () => {
    const rootDir = path.join(tempDir, 'store');
    const storage = createFileSystemStorage(rootDir);

    await expect(storage.openRead('nicht-vorhanden.stl')).rejects.toThrow();
  });

  it('lehnt ungueltige Schluessel bei save, openRead und remove ab und schuetzt Dateien ausserhalb', async () => {
    const rootDir = path.join(tempDir, 'store');
    const storage = createFileSystemStorage(rootDir);

    const outsidePath = path.join(tempDir, 'x.stl');
    await fs.writeFile(outsidePath, Buffer.from('aussen-geschuetzt', 'utf8'));

    const uploadPath = path.join(tempDir, 'upload.stl');
    await fs.writeFile(uploadPath, Buffer.from('upload-daten', 'utf8'));

    const invalidKeys = ['../x.stl', 'a/b.stl', 'a\\b.stl', 'A.stl', 'x.exe', '.stl', ''];

    for (const key of invalidKeys) {
      await expect(storage.save(key, uploadPath)).rejects.toThrow();
      await expect(storage.openRead(key)).rejects.toThrow();
      await expect(storage.remove(key)).rejects.toThrow();
    }

    // Datei ausserhalb des Speicherordners und Quelle bleiben unberuehrt
    expect(await fs.readFile(outsidePath, 'utf8')).toBe('aussen-geschuetzt');
    expect(await fs.readFile(uploadPath, 'utf8')).toBe('upload-daten');
  });

  it('entfernt nach gescheitertem copyFile nur die selbst angelegte Zieldatei', async () => {
    const storage = createFileSystemStorage(tempDir);
    const source = path.join(tempDir, 'quelle.stl');
    const oldFile = path.join(tempDir, 'alt.stl');
    await fs.writeFile(source, 'neu');
    await fs.writeFile(oldFile, 'alt');
    const fail = (code: string) => Object.assign(new Error(code), { code });

    // Kein Hardlink moeglich, die Kopie bricht nach halbem Schreiben ab
    vi.spyOn(promises, 'link').mockRejectedValue(fail('EXDEV'));
    const copy = vi.spyOn(promises, 'copyFile').mockImplementationOnce(async (_from, to) => {
      await fs.writeFile(to, 'ha');
      throw fail('ENOSPC');
    });
    await expect(storage.save('halb.stl', source)).rejects.toThrow('ENOSPC');
    await expect(fs.access(path.join(tempDir, 'halb.stl'))).rejects.toThrow();

    copy.mockRestore(); // echtes copyFile meldet EEXIST
    await expect(storage.save('alt.stl', source)).rejects.toThrow('EEXIST');
    expect(await fs.readFile(oldFile, 'utf8')).toBe('alt');
    expect(await fs.readFile(source, 'utf8')).toBe('neu');
    vi.restoreAllMocks();
  });

  it('erlaubt Schluessel mit Endung .obj', async () => {
    const rootDir = path.join(tempDir, 'store');
    const storage = createFileSystemStorage(rootDir);

    const sourcePath = path.join(tempDir, 'mesh.obj');
    const payload = Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n', 'utf8');
    await fs.writeFile(sourcePath, payload);

    await storage.save('part-42.obj', sourcePath);
    await expect(fs.access(sourcePath)).rejects.toThrow();

    const stored = await readStreamToBuffer(await storage.openRead('part-42.obj'));
    expect(stored.equals(payload)).toBe(true);

    await storage.remove('part-42.obj');
    await expect(storage.openRead('part-42.obj')).rejects.toThrow();
  });
});
