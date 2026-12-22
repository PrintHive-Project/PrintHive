import { randomBytes, randomUUID } from 'node:crypto';
import { access, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DeleteBucketCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Muss vor dem Laden der config stehen, deshalb vi.hoisted
const s3 = vi.hoisted(() => {
  const endpoint = process.env.TEST_S3_ENDPOINT;
  const settings = {
    endpoint: endpoint ?? '',
    accessKey: process.env.TEST_S3_ACCESS_KEY ?? 'testadmin',
    secretKey: process.env.TEST_S3_SECRET_KEY ?? 'testadmin-local-only',
    bucket: `printhive-test-${Date.now()}-${process.pid}`,
  };
  if (endpoint) {
    Object.assign(process.env, {
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: settings.endpoint,
      S3_ACCESS_KEY: settings.accessKey,
      S3_SECRET_KEY: settings.secretKey,
      S3_BUCKET_MODELS: settings.bucket,
    });
  }
  return { ...settings, enabled: Boolean(endpoint) };
});

import { createApp } from '../src/app';
import { config } from '../src/config';
import { db, pool } from '../src/db/client';
import { orders } from '../src/db/schema';
import { createStorage, type FileStorage } from '../src/services/storage';
import { ORIGIN, resetDb, signUp } from './helpers';

it('läuft in der CI nie übersprungen', () => {
  if (process.env.CI) expect(process.env.TEST_S3_ENDPOINT).toBeTruthy();
});

const title = s3.enabled ? 'S3-Speicher' : 'S3-Speicher (übersprungen: TEST_S3_ENDPOINT fehlt)';

describe.skipIf(!s3.enabled)(title, () => {
  let storage: FileStorage;
  let workDir = '';

  beforeAll(async () => {
    workDir = await mkdtemp(path.join(os.tmpdir(), 'printhive-s3-'));
    storage = createStorage(config);
    await storage.init();
  });

  // Test-Bucket samt Inhalt wieder loeschen
  afterAll(async () => {
    const client = new S3Client({
      endpoint: s3.endpoint,
      region: 'eu-central-1',
      forcePathStyle: true,
      credentials: { accessKeyId: s3.accessKey, secretAccessKey: s3.secretKey },
    });
    const Bucket = s3.bucket;
    const list = await client.send(new ListObjectsV2Command({ Bucket }));
    for (const { Key } of list.Contents ?? []) {
      await client.send(new DeleteObjectCommand({ Bucket, Key }));
    }
    await client.send(new DeleteBucketCommand({ Bucket }));
    client.destroy();
    await rm(workDir, { recursive: true, force: true });
    await rm(config.uploadDir, { recursive: true, force: true });
    await pool.end();
  });

  const newKey = () => `${randomUUID()}.stl`;

  async function source(content: Buffer | string): Promise<string> {
    const file = path.join(workDir, randomUUID());
    await writeFile(file, content);
    return file;
  }

  async function read(key: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of await storage.openRead(key)) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  }

  it('legt den Bucket an und verträgt einen zweiten Start', async () => {
    await expect(storage.init()).resolves.toBeUndefined();
  });

  it('meldet falsche Zugangsdaten beim Start', async () => {
    if (config.storage.driver !== 's3') throw new Error('falscher Treiber');
    const wrong = createStorage({
      ...config,
      storage: { driver: 's3', s3: { ...config.storage.s3, secretKey: 'falsch-falsch' } },
    });
    await expect(wrong.init()).rejects.toThrow('S3-Speicher');
  });

  it('lädt eine größere Datei als Stream hoch und übernimmt die Quelle', async () => {
    const content = randomBytes(8 * 1024 * 1024);
    const file = await source(content);
    const key = newKey();
    await storage.save(key, file);
    await expect(access(file)).rejects.toThrow();
    expect((await read(key)).equals(content)).toBe(true);
    await storage.remove(key);
  });

  it('überschreibt nie und lässt die neue Quelle liegen', async () => {
    const key = newKey();
    await storage.save(key, await source('alt'));
    const second = await source('neu');
    await expect(storage.save(key, second)).rejects.toThrow();
    expect((await read(key)).toString()).toBe('alt');
    expect(await readFile(second, 'utf8')).toBe('neu');
  });

  it('lässt bei gleichzeitigem Speichern genau eines gewinnen', async () => {
    for (let round = 0; round < 5; round += 1) {
      const key = newKey();
      const results = await Promise.allSettled([
        storage.save(key, await source('a')),
        storage.save(key, await source('b')),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect((await read(key)).toString()).toBe(results[0].status === 'fulfilled' ? 'a' : 'b');
    }
  });

  it('löscht und ignoriert ein zweites Löschen', async () => {
    const key = newKey();
    await storage.save(key, await source('weg'));
    await storage.remove(key);
    await expect(storage.openRead(key)).rejects.toThrow();
    await expect(storage.remove(key)).resolves.toBeUndefined();
  });

  it('liefert über den signierten Link einen Download, sonst nichts', async () => {
    const key = newKey();
    await storage.save(key, await source('inhalt'));
    const link = await storage.createDownloadUrl(key, 'Würfel "a".stl', 300);

    const response = await fetch(link);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('inhalt');
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="W_rfel _a_.stl"; filename*=UTF-8\'\'W%C3%BCrfel%20%22a%22.stl'
    );

    // Bucket ist privat
    const plain = new URL(link);
    plain.search = '';
    expect((await fetch(plain)).status).toBe(403);

    const other = newKey();
    await storage.save(other, await source('fremd'));
    const changes: ((url: URL) => void)[] = [
      (url) => (url.pathname = url.pathname.replace(key, other)),
      (url) => url.searchParams.set('response-content-disposition', 'inline'),
      (url) => url.searchParams.set('X-Amz-Expires', '3000'),
      (url) => url.searchParams.set('X-Amz-Signature', '0'.repeat(64)),
    ];
    for (const change of changes) {
      const url = new URL(link);
      change(url);
      expect((await fetch(url)).status, url.search).toBe(403);
    }
  });

  it('lässt den Link ablaufen', async () => {
    const key = newKey();
    await storage.save(key, await source('kurz'));
    const link = await storage.createDownloadUrl(key, 'a.stl', 1);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect((await fetch(link)).status).toBe(403);
  });

  it('führt Upload und Download durch die ganze App', async () => {
    await resetDb();
    const app = createApp({ storage });
    const cube = await readFile(
      path.resolve(__dirname, '../../../packages/test-assets/sample_cube.stl')
    );
    const owner = await signUp(app);
    const stranger = await signUp(app);
    const created = await request(app)
      .post('/api/v1/orders/upload')
      .set('Origin', ORIGIN)
      .set('Cookie', owner.cookie)
      .attach('file', cube, 'wuerfel.stl');
    expect(created.status).toBe(201);
    const id: string = created.body.data.id;
    const [order] = await db.select().from(orders).where(eq(orders.id, id));
    expect((await read(order.fileKey)).equals(cube)).toBe(true);

    // Nichts bleibt lokal liegen, auch nicht im Temp-Ordner
    const local = await readdir(config.uploadDir, { recursive: true, withFileTypes: true });
    expect(local.filter((entry) => entry.isFile())).toEqual([]);

    const denied = await request(app)
      .get(`/api/v1/orders/${id}/download`)
      .set('Cookie', stranger.cookie);
    expect(denied.status).toBe(404);

    const link = await request(app)
      .get(`/api/v1/orders/${id}/download`)
      .set('Cookie', owner.cookie);
    expect(link.status).toBe(200);
    const url = new URL(link.body.data.url);
    expect(url.origin).toBe(new URL(s3.endpoint).origin);
    const file = await fetch(url);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer()).equals(cube)).toBe(true);

    // Die API-eigene Datei-Route gibt es beim S3-Treiber nicht
    expect((await request(app).get(`/api/v1/files/${order.fileKey}`)).status).toBe(404);
  });
});
