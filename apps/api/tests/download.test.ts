import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderStatus } from '@printhive/shared-types';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { db, pool } from '../src/db/client';
import { orders } from '../src/db/schema';
import { createFileSystemStorage } from '../src/services/storage';
import { createLinkSigner } from '../src/services/storage/links';
import { ORIGIN, makeRole, resetDb, signUp } from './helpers';

const storage = createFileSystemStorage(
  config.uploadDir,
  createLinkSigner(config.apiUrl, config.authSecret)
);
const app = createApp({ storage });
const cubePath = path.resolve(__dirname, '../../../packages/test-assets/sample_cube.stl');

beforeEach(async () => {
  await resetDb();
  await rm(config.uploadDir, { recursive: true, force: true });
  await mkdir(config.uploadDir, { recursive: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await rm(config.uploadDir, { recursive: true, force: true });
  await pool.end();
});

async function createOrder(name = 'wuerfel.stl') {
  const owner = await signUp(app);
  const response = await request(app)
    .post('/api/v1/orders/upload')
    .set('Origin', ORIGIN)
    .set('Cookie', owner.cookie)
    .attach('file', await readFile(cubePath), name);
  const id: string = response.body.data.id;
  const [row] = await db.select().from(orders).where(eq(orders.id, id));
  return { owner, id, fileKey: row.fileKey };
}

async function setStatus(id: string, status: OrderStatus): Promise<void> {
  // Ab dem Absenden verlangt die Datenbank ein Material
  const material = status === 'DRAFT' ? null : 'PLA';
  await db.update(orders).set({ status, material }).where(eq(orders.id, id));
}

const askLink = (id: string, cookie: string) =>
  request(app).get(`/api/v1/orders/${id}/download`).set('Cookie', cookie);

async function linkFor(id: string, cookie: string): Promise<URL> {
  const response = await askLink(id, cookie);
  expect(response.status).toBe(200);
  return new URL(response.body.data.url);
}

// Ohne Cookie: allein die Signatur zaehlt
const follow = (url: URL) => request(app).get(url.pathname + url.search);

async function userWithRole(role: 'customer' | 'operator' | 'admin') {
  const user = await signUp(app);
  await makeRole(user.userId, role);
  return user;
}

describe('Download-Link anfordern', () => {
  it('liefert dem Eigentümer einen Link für fünf Minuten', async () => {
    const { owner, id, fileKey } = await createOrder();
    const before = Date.now();
    const response = await askLink(id, owner.cookie);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const url = new URL(response.body.data.url);
    expect(url.origin).toBe(config.apiUrl);
    expect(url.pathname).toBe(`/api/v1/files/${fileKey}`);
    const expiresAt = Date.parse(response.body.data.expiresAt);
    expect(expiresAt).toBeGreaterThan(before + 298_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 300_000);
    expect(expiresAt).toBeLessThanOrEqual(Number(url.searchParams.get('expires')) * 1000);
  });

  it('verlangt eine Anmeldung', async () => {
    const { id } = await createOrder();
    expect((await request(app).get(`/api/v1/orders/${id}/download`)).status).toBe(401);
  });

  it('gibt fremden Kunden in keinem Status einen Link', async () => {
    const { id } = await createOrder();
    const stranger = await userWithRole('customer');
    for (const status of ['DRAFT', 'SUBMITTED', 'DONE'] as const) {
      await setStatus(id, status);
      const response = await askLink(id, stranger.cookie);
      expect(response.status, status).toBe(404);
      expect(response.body.error.code).toBe('ORDER_NOT_FOUND');
    }
  });

  it.each(['operator', 'admin'] as const)(
    '%s bekommt alles außer fremde Entwürfe',
    async (role) => {
      const { id } = await createOrder();
      const staff = await userWithRole(role);
      const draft = await askLink(id, staff.cookie);
      expect(draft.status).toBe(404);
      expect(draft.body.error.code).toBe('ORDER_NOT_FOUND');
      for (const status of ['SUBMITTED', 'PRINTING', 'DONE', 'REJECTED', 'ARCHIVED'] as const) {
        await setStatus(id, status);
        expect((await askLink(id, staff.cookie)).status, status).toBe(200);
      }
    }
  );

  it('gibt Betreibern den eigenen Entwurf', async () => {
    const { owner, id } = await createOrder();
    await makeRole(owner.userId, 'operator');
    expect((await askLink(id, owner.cookie)).status).toBe(200);
  });

  it('meldet unbekannte und ungültige Nummern als 404', async () => {
    const admin = await userWithRole('admin');
    for (const id of ['00000000-0000-0000-0000-000000000000', 'keine-uuid']) {
      const response = await askLink(id, admin.cookie);
      expect(response.status, id).toBe(404);
      expect(response.body.error.code).toBe('ORDER_NOT_FOUND');
    }
  });
});

describe('Datei über den signierten Link', () => {
  it('liefert die Datei mit sicheren Kopfzeilen', async () => {
    const { owner, id } = await createOrder('Würfel für Öfen.stl');
    const response = await follow(await linkFor(id, owner.cookie))
      .set('Origin', ORIGIN)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
    const cube = await readFile(cubePath);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(cube);
    expect(response.headers).toMatchObject({
      'content-type': 'application/octet-stream',
      'content-length': String(cube.length),
      'content-disposition':
        'attachment; filename="W_rfel f_r _fen.stl"; ' +
        "filename*=UTF-8''W%C3%BCrfel%20f%C3%BCr%20%C3%96fen.stl",
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
      'cross-origin-resource-policy': 'cross-origin',
      'access-control-allow-origin': ORIGIN,
    });
  });

  it('antwortet auf HEAD ohne Inhalt', async () => {
    const { owner, id } = await createOrder();
    const url = await linkFor(id, owner.cookie);
    const response = await request(app).head(url.pathname + url.search);
    expect(response.status).toBe(200);
    expect(Number(response.headers['content-length'])).toBeGreaterThan(0);
  });

  it('lehnt jede Änderung mit 403 ab, auch für eine fremde vorhandene Datei', async () => {
    const { owner, id } = await createOrder();
    const other = await createOrder();
    const url = await linkFor(id, owner.cookie);
    const signature = url.searchParams.get('signature') ?? '';

    const changed = (change: (copy: URL) => void): URL => {
      const copy = new URL(url);
      change(copy);
      return copy;
    };
    const cases: [string, URL][] = [
      ['Schlüssel', changed((u) => (u.pathname = `/api/v1/files/${other.fileKey}`))],
      ['Pfad', changed((u) => (u.pathname = '/api/v1/files/..%2F..%2Fpackage.json'))],
      ['Name', changed((u) => u.searchParams.set('name', 'anders.stl'))],
      ['Ablauf', changed((u) => u.searchParams.set('expires', '9999999999'))],
      [
        'Signatur',
        changed((u) =>
          u.searchParams.set(
            'signature',
            (signature.startsWith('A') ? 'B' : 'A') + signature.slice(1)
          )
        ),
      ],
      ['ohne Signatur', changed((u) => u.searchParams.delete('signature'))],
      ['ohne Ablauf', changed((u) => u.searchParams.delete('expires'))],
      ['ohne Name', changed((u) => u.searchParams.delete('name'))],
      ['doppelter Name', changed((u) => u.searchParams.append('name', 'b.stl'))],
    ];
    for (const [label, link] of cases) {
      const response = await follow(link);
      expect(response.status, label).toBe(403);
      expect(response.body.error.code, label).toBe('LINK_INVALID');
    }
    expect((await follow(url)).status).toBe(200);
  });

  it('lehnt abgelaufene Links mit 403 ab', async () => {
    const { owner, id } = await createOrder();
    const url = await linkFor(id, owner.cookie);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000);
    const response = await follow(url);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('LINK_INVALID');
  });

  it('meldet eine fehlende Datei als 404', async () => {
    const { owner, id, fileKey } = await createOrder();
    const url = await linkFor(id, owner.cookie);
    await rm(path.join(config.uploadDir, fileKey));
    const response = await follow(url);
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('FILE_NOT_FOUND');
  });

  it('schließt die Datei, wenn der Client abbricht', async () => {
    const { owner, id, fileKey } = await createOrder();
    await writeFile(path.join(config.uploadDir, fileKey), Buffer.alloc(32 * 1024 * 1024));
    const url = await linkFor(id, owner.cookie);

    const original = storage.openDownload.bind(storage);
    let stream: Readable | undefined;
    vi.spyOn(storage, 'openDownload').mockImplementation(async (key) => {
      const file = await original(key);
      stream = file?.stream;
      return file;
    });

    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    try {
      await new Promise<void>((resolve, reject) => {
        const req = get({ port, path: url.pathname + url.search }, (res) => {
          res.once('data', () => {
            req.destroy();
            resolve();
          });
        });
        req.once('error', reject);
      });
      await vi.waitFor(() => expect(stream?.closed).toBe(true));
      expect(stream?.readableEnded).toBe(false);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
