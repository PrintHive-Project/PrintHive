import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { db, pool } from '../src/db/client';
import { meshResults, orderStatusHistory, orders } from '../src/db/schema';
import { displayName } from '../src/routes/orders';
import { analyzeMeshInWorker } from '../src/services/mesh';
import { ORIGIN, resetDb, signUp } from './helpers';

// Echter Worker, einzelne Tests koennen ihn scheitern lassen
vi.mock('../src/services/mesh', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/services/mesh')>();
  return { ...original, analyzeMeshInWorker: vi.fn(original.analyzeMeshInWorker) };
});

const app = createApp();
const tempDir = path.join(config.uploadDir, 'tmp');
const assets = path.resolve(__dirname, '../../../packages/test-assets');
const cubePath = path.join(assets, 'sample_cube.stl');

beforeEach(async () => {
  await resetDb();
  await rm(config.uploadDir, { recursive: true, force: true });
  await mkdir(config.uploadDir, { recursive: true });
});

afterAll(async () => {
  await rm(config.uploadDir, { recursive: true, force: true });
  await pool.end();
});

async function filesIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}

function upload(cookie: string, content: Buffer | string, name = 'wuerfel.stl', target = app) {
  return request(target)
    .post('/api/v1/orders/upload')
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .attach('file', Buffer.from(content), name);
}

async function expectNothingStored(): Promise<void> {
  expect(await filesIn(config.uploadDir)).toEqual([]);
  expect(await filesIn(tempDir)).toEqual([]);
  expect(await db.select().from(orders)).toEqual([]);
  expect(await db.select().from(meshResults)).toEqual([]);
  expect(await db.select().from(orderStatusHistory)).toEqual([]);
}

describe('Upload', () => {
  it('speichert Datei und füllt drei Tabellen', async () => {
    const cube = await readFile(cubePath);
    const { cookie, userId } = await signUp(app);
    const response = await upload(cookie, cube);
    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      userId,
      fileName: 'wuerfel.stl',
      fileSizeBytes: cube.length,
      status: 'DRAFT',
      analysis: { checkStatus: 'PASSED', isWatertight: true, volumeCm3: 8, defectEdges: [] },
    });
    expect(response.body.data.analysis.triangleCount).toBeGreaterThan(0);
    expect(response.body.data.analysis.boundingBox.x).toBeGreaterThan(0);

    const [order] = await db.select().from(orders);
    expect(order.fileKey).toMatch(/^[0-9a-f-]{36}\.stl$/);
    expect(await filesIn(config.uploadDir)).toEqual([order.fileKey]);
    expect(await readFile(path.join(config.uploadDir, order.fileKey))).toEqual(cube);
    expect(await filesIn(tempDir)).toEqual([]);
    const [mesh] = await db.select().from(meshResults);
    expect(mesh.checkedAt).not.toBeNull();
    expect(await db.select().from(orderStatusHistory)).toMatchObject([
      { orderId: order.id, status: 'DRAFT', changedBy: userId },
    ]);

    // Der Speicherschluessel taucht in keiner Antwort auf
    const list = await request(app).get('/api/v1/orders').set('Cookie', cookie);
    const single = await request(app).get(`/api/v1/orders/${order.id}`).set('Cookie', cookie);
    for (const text of [response.text, list.text, single.text]) {
      expect(text).not.toContain(order.fileKey);
      expect(text).not.toContain('fileKey');
    }
  });

  it('nimmt OBJ an und behält die Endung im Speicherschlüssel', async () => {
    const { cookie } = await signUp(app);
    const response = await upload(cookie, await readFile(path.join(assets, 'sample_cube.obj')), 'Teil.OBJ');
    expect(response.status).toBe(201);
    expect(response.body.data.analysis).toMatchObject({ checkStatus: 'PASSED', volumeCm3: 8 });
    const [order] = await db.select().from(orders);
    expect(order.fileKey).toMatch(/^[0-9a-f-]{36}\.obj$/);
    expect(await filesIn(config.uploadDir)).toEqual([order.fileKey]);
  });

  it('liefert defekte Kanten in Upload und Detail, aber nicht in der Liste', async () => {
    const { cookie } = await signUp(app);
    const created = await upload(cookie, await readFile(path.join(assets, 'cube_open.stl')));
    expect(created.body.data.analysis).toMatchObject({ checkStatus: 'FAILED', isWatertight: false });
    expect(created.body.data.analysis.defectEdges).toHaveLength(4);
    const id: string = created.body.data.id;
    const single = await request(app).get(`/api/v1/orders/${id}`).set('Cookie', cookie);
    expect(single.body.data).toEqual({ ...created.body.data, history: expect.any(Array) });
    const list = await request(app).get('/api/v1/orders').set('Cookie', cookie);
    expect(list.body.data[0].analysis.defectEdges).toEqual([]);
  });

  it('verlangt eine Anmeldung und legt nichts an', async () => {
    const response = await upload('', await readFile(cubePath));
    expect(response.status).toBe(401);
    await expectNothingStored();
  });

  it('lehnt fremde Herkunft ab', async () => {
    const { cookie } = await signUp(app);
    const response = await upload(cookie, 'x').set('Origin', 'https://boese.example.test');
    expect(response.status).toBe(403);
    await expectNothingStored();
  });

  it('lehnt zu große Dateien mit 413 ab', async () => {
    const small = createApp({ maxUploadBytes: 1024 });
    const { cookie } = await signUp(small);
    // Knapp drueber (multer) und weit drueber (Content-Length)
    for (const size of [2048, 200 * 1024]) {
      const response = await upload(cookie, Buffer.alloc(size, 'a'), 'gross.stl', small);
      expect(response.status, String(size)).toBe(413);
      expect(response.body.error.code).toBe('FILE_TOO_LARGE');
    }
    await expectNothingStored();
  });

  // "Connection: close" wie hinter Nginx: ohne Weiterlesen kommt nur ECONNRESET an
  it('liefert frühe Fehler auch, während der Client noch sendet', async () => {
    const small = createApp({ maxUploadBytes: 1024 * 1024 });
    const { cookie } = await signUp(small);
    const server = small.listen(0);
    const { port } = server.address() as AddressInfo;
    const body = Buffer.concat([
      Buffer.from('--abc\r\nContent-Disposition: form-data; name="file"; filename="a.stl"\r\n\r\n'),
      Buffer.alloc(8 * 1024 * 1024, 'a'),
      Buffer.from('\r\n--abc--\r\n'),
    ]);
    const send = (headers: Record<string, string | number>) =>
      new Promise<string>((resolve, reject) => {
        const req = httpRequest({
          port,
          agent: false,
          method: 'POST',
          path: '/api/v1/orders/upload',
          headers: {
            origin: ORIGIN,
            'content-type': 'multipart/form-data; boundary=abc',
            ...headers,
          },
        });
        req.on('response', (res) => {
          let text = '';
          res.on('data', (chunk: Buffer) => (text += chunk.toString()));
          res.on('end', () => resolve(`${res.statusCode} ${JSON.parse(text).error.code}`));
        });
        req.on('error', reject);
        req.end(body);
      });
    try {
      // Mit Laengenangabe (vorab) und ohne (erst multer merkt es)
      for (let i = 0; i < 5; i += 1) {
        expect(await send({ cookie, 'content-length': body.length })).toBe('413 FILE_TOO_LARGE');
        expect(await send({ cookie })).toBe('413 FILE_TOO_LARGE');
        expect(await send({ 'content-length': body.length })).toBe('401 UNAUTHENTICATED');
      }
    } finally {
      server.closeAllConnections();
      server.close();
    }
    await expectNothingStored();
  });

  it('lehnt andere Endungen mit 415 ab, .STL ist erlaubt', async () => {
    const cube = await readFile(cubePath);
    const { cookie } = await signUp(app);
    for (const name of ['modell.3mf', 'modell.stl.exe', 'modell']) {
      const response = await upload(cookie, cube, name);
      expect(response.status, name).toBe(415);
      expect(response.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    }
    await expectNothingStored();
    expect((await upload(cookie, cube, 'GROSS.STL')).status).toBe(201);
  });

  it('lehnt kaputte und leere Dateien mit 422 ohne Reste ab', async () => {
    const { cookie } = await signUp(app);
    for (const content of ['das ist kein Modell', '', 'solid x\nendsolid x\n']) {
      const response = await upload(cookie, content);
      expect(response.status, content).toBe(422);
      expect(response.body.error.code).toBe('INVALID_MODEL');
    }
    await expectNothingStored();
  });

  it('bildet fehlerhafte Uploads auf 400 ab', async () => {
    const { cookie } = await signUp(app);
    const send = () =>
      request(app).post('/api/v1/orders/upload').set('Origin', ORIGIN).set('Cookie', cookie);
    const file = Buffer.from('x');
    const cases: [string, request.Test, string][] = [
      ['ohne Datei', send(), 'FILE_MISSING'],
      ['zwei Dateien', send().attach('file', file, 'a.stl').attach('file', file, 'b.stl'), 'TOO_MANY_FILES'],
      ['falsches Feld', send().attach('datei', file, 'a.stl'), 'UNEXPECTED_FILE'],
      ['Textfeld', send().field('name', 'x'), 'INVALID_UPLOAD'],
      ['ohne Boundary', send().set('Content-Type', 'multipart/form-data').send('abc'), 'INVALID_UPLOAD'],
      [
        'abgeschnitten',
        send()
          .set('Content-Type', 'multipart/form-data; boundary=abc')
          .send('--abc\r\nContent-Disposition: form-data; name="file"; filename="a.stl"\r\n\r\nxx'),
        'INVALID_UPLOAD',
      ],
    ];
    for (const [label, pending, code] of cases) {
      const response = await pending;
      expect(response.status, label).toBe(400);
      expect(response.body.error.code, label).toBe(code);
    }
    await expectNothingStored();
  });

  it('behält Umlaute und räumt den Dateinamen auf', async () => {
    const cube = await readFile(cubePath);
    const { cookie } = await signUp(app);
    const umlaut = await upload(cookie, cube, 'Würfel für Öfen ß.stl');
    expect(umlaut.body.data.fileName).toBe('Würfel für Öfen ß.stl');
    const long = await upload(cookie, cube, `${'ä'.repeat(300)}.stl`);
    expect(long.body.data.fileName).toBe(`${'ä'.repeat(251)}.stl`);
    const nasty = await upload(cookie, cube, '../../boese\u0085\u202e.stl');
    expect(nasty.body.data.fileName).toBe('boese.stl');
    // ASCII-Steuerzeichen im Kopf lehnt schon der Parser ab, deshalb direkt geprueft
    expect(displayName('C:\\x\\y/bo\u0000es\u0007e\u007f.stl')).toBe('boese.stl');
    const control = await upload(cookie, cube, 'bo\u0007ese.stl');
    expect(control.status).toBeLessThan(500);
  });

  it('begrenzt Uploads pro Benutzer', async () => {
    const limited = createApp({ uploadLimit: 2 });
    const cube = await readFile(cubePath);
    const first = await signUp(limited);
    const second = await signUp(limited);
    for (let i = 0; i < 2; i += 1) {
      expect((await upload(first.cookie, cube, 'a.stl', limited)).status).toBe(201);
    }
    const blocked = await upload(first.cookie, cube, 'a.stl', limited);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect((await upload(second.cookie, cube, 'a.stl', limited)).status).toBe(201);
  });

  it('legt bei abgebrochener Prüfung einen Entwurf mit PENDING an', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(analyzeMeshInWorker).mockRejectedValueOnce(new Error('Zeitlimit'));
    const { cookie } = await signUp(app);
    const response = await upload(cookie, await readFile(cubePath));
    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      status: 'DRAFT',
      analysis: {
        checkStatus: 'PENDING',
        triangleCount: null,
        boundingBox: null,
        warnings: ['Prüfung konnte nicht abgeschlossen werden.'],
      },
    });
    expect((await db.select().from(meshResults))[0].checkedAt).toBeNull();
    expect(await filesIn(config.uploadDir)).toHaveLength(1);
    log.mockRestore();
  });

  it('entfernt die Datei wieder, wenn die Datenbank scheitert', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const transaction = vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('DB weg'));
    const { cookie } = await signUp(app);
    const response = await upload(cookie, await readFile(cubePath));
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    await expectNothingStored();
    transaction.mockRestore();
    log.mockRestore();
  });

  it('lässt nach einem Abbruch des Clients keine Temp-Datei liegen', async () => {
    const { cookie } = await signUp(app);
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    try {
      const req = httpRequest({
        port,
        path: '/api/v1/orders/upload',
        method: 'POST',
        headers: {
          cookie,
          origin: ORIGIN,
          'content-type': 'multipart/form-data; boundary=abc',
          'content-length': 1_000_000,
        },
      });
      req.on('error', () => undefined);
      req.write('--abc\r\nContent-Disposition: form-data; name="file"; filename="a.stl"\r\n\r\n');
      req.write(Buffer.alloc(200_000, 'a'));
      await vi.waitFor(async () => expect(await filesIn(tempDir)).toHaveLength(1));
      req.destroy();
      await vi.waitFor(async () => expect(await filesIn(tempDir)).toEqual([]));
    } finally {
      server.closeAllConnections();
      server.close();
    }
    await expectNothingStored();
  });
});

describe('Eigene Aufträge', () => {
  it('führt von der Registrierung bis zur Liste, neueste zuerst', async () => {
    const cube = await readFile(cubePath);
    const { cookie } = await signUp(app);
    expect((await request(app).get('/api/v1/orders').set('Cookie', cookie)).body.data).toEqual([]);
    const first = await upload(cookie, cube, 'erster.stl');
    const second = await upload(cookie, cube, 'zweiter.stl');
    const list = await request(app).get('/api/v1/orders').set('Cookie', cookie);
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([second.body.data, first.body.data]);
  });

  it('zeigt Kunden nur eigene Aufträge', async () => {
    const owner = await signUp(app);
    const other = await signUp(app);
    const created = await upload(owner.cookie, await readFile(cubePath));
    const id: string = created.body.data.id;

    const own = await request(app).get(`/api/v1/orders/${id}`).set('Cookie', owner.cookie);
    expect(own.status).toBe(200);
    expect(own.body.data).toEqual({
      ...created.body.data,
      history: [{ status: 'DRAFT', createdAt: expect.any(String) }],
    });

    const list = await request(app).get('/api/v1/orders').set('Cookie', other.cookie);
    expect(list.body.data).toEqual([]);
    for (const wanted of [id, '00000000-0000-0000-0000-000000000000', 'keine-uuid']) {
      const response = await request(app).get(`/api/v1/orders/${wanted}`).set('Cookie', other.cookie);
      expect(response.status, wanted).toBe(404);
      expect(response.body.error.code).toBe('ORDER_NOT_FOUND');
    }
  });

  it('verlangt eine Anmeldung', async () => {
    expect((await request(app).get('/api/v1/orders')).status).toBe(401);
    expect((await request(app).get('/api/v1/orders/keine-uuid')).status).toBe(401);
  });
});
