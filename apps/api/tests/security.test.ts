import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { pool } from '../src/db/client';
import { analyzeMeshInWorker } from '../src/services/mesh';
import { removeStaleTempFiles } from '../src/services/tempFiles';
import { ORIGIN, resetDb, signUp } from './helpers';

const app = createApp();
const tempDir = path.join(config.uploadDir, 'tmp');
const TETRAHEDRON = 'v 0 0 0\nv 10 0 0\nv 0 10 0\nv 0 0 10\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n';

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await pool.end();
});

function upload(cookie: string, target = app) {
  return request(target)
    .post('/api/v1/orders/upload')
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .attach('file', Buffer.from(TETRAHEDRON), 'a.obj');
}

const tempFiles = () => readdir(tempDir).catch(() => []);

describe('Verfügbarkeit', () => {
  it('lehnt Uploads mit 507 ab, wenn die Plattenreserve unterschritten ist', async () => {
    const full = createApp({ minFreeDiskBytes: Number.MAX_SAFE_INTEGER });
    const { cookie } = await signUp(full);
    const response = await upload(cookie, full);
    expect(response.status).toBe(507);
    expect(response.body.error.code).toBe('STORAGE_FULL');
    expect(await tempFiles()).toHaveLength(0);
  });

  it('antwortet bei voller Prüf-Warteschlange mit 503 und Retry-After', async () => {
    const { cookie } = await signUp(app);
    await mkdir(config.uploadDir, { recursive: true });
    const model = path.join(config.uploadDir, 'queue.obj');
    await writeFile(model, TETRAHEDRON);
    // 2 laufen, 10 warten
    const running = Array.from({ length: 12 }, () =>
      analyzeMeshInWorker(model, 'obj', config.buildVolume)
    );
    const response = await upload(cookie);
    await Promise.all(running);
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('BUSY');
    expect(response.headers['retry-after']).toBe('30');
    expect(await tempFiles()).toHaveLength(0);
    // Danach geht es wieder
    expect((await upload(cookie)).status).toBe(201);
  }, 90_000);

  it('antwortet auf einen JSON-Upload, statt die Anfrage hängen zu lassen', async () => {
    const { cookie } = await signUp(app);
    const response = await request(app)
      .post('/api/v1/orders/upload')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({})
      .timeout(5000);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('FILE_MISSING');
  });

  it('räumt beim Start nur alte Temp-Dateien weg', async () => {
    const dir = path.join(os.tmpdir(), `printhive-stale-${process.pid}`);
    await mkdir(path.join(dir, 'ordner'), { recursive: true });
    await writeFile(path.join(dir, 'alt'), 'x');
    await writeFile(path.join(dir, 'neu'), 'x');
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(path.join(dir, 'alt'), old, old);
    await removeStaleTempFiles(dir);
    expect((await readdir(dir)).sort()).toEqual(['neu', 'ordner']);
    await expect(removeStaleTempFiles(path.join(dir, 'fehlt'))).resolves.toBeUndefined();
  });
});
