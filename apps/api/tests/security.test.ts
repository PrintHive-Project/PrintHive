import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises';
import { connect, type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { db, pool } from '../src/db/client';
import { users } from '../src/db/schema';
import { analyzeMeshInWorker } from '../src/services/mesh';
import { removeStaleTempFiles } from '../src/services/tempFiles';
import { ORIGIN, PASSWORD, cookieFrom, makeRole, resetDb, signUp } from './helpers';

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
    // 2 laufen, 40 warten
    const running = Array.from({ length: 42 }, () =>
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

const post = (url: string, target = app) => request(target).post(url).set('Origin', ORIGIN);
const get = (url: string, cookie: string) => request(app).get(url).set('Cookie', cookie);

describe('Anmeldung und Sitzung', () => {
  it('hat alle nicht gebrauchten Better-Auth-Routen geschlossen', async () => {
    const { cookie, email } = await signUp(app);
    const closed: ['get' | 'post', string][] = [
      ['post', 'update-session'],
      ['post', 'delete-user'],
      ['post', 'change-email'],
      ['post', 'verify-password'],
      ['post', 'request-password-reset'],
      ['post', 'reset-password'],
      ['post', 'send-verification-email'],
      ['post', 'sign-in/social'],
      ['post', 'link-social'],
      ['post', 'unlink-account'],
      ['post', 'get-access-token'],
      ['post', 'refresh-token'],
      ['post', 'revoke-session'],
      ['post', 'revoke-sessions'],
      ['get', 'list-accounts'],
      ['get', 'account-info'],
      ['get', 'error?error=x'],
      ['get', 'verify-email?token=x'],
      ['get', 'reset-password/x'],
      ['get', 'callback/github'],
      ['get', 'delete-user/callback'],
    ];
    for (const [method, route] of closed) {
      const url = `/api/v1/auth/${route}`;
      const response = await request(app)[method](url)
        .set('Origin', ORIGIN)
        .set('Cookie', cookie)
        .send(method === 'post' ? { email, name: 'x' } : undefined);
      expect(response.status, route).toBe(404);
    }
  });

  it('prüft Name und E-Mail bei der Registrierung und nimmt kein Bild an', async () => {
    const signUpWith = (extra: object) =>
      post('/api/v1/auth/sign-up/email').send({
        name: 'Test',
        email: 'feld@example.test',
        password: PASSWORD,
        ...extra,
      });
    for (const extra of [
      { name: '' },
      { name: '   ' },
      { name: 'x'.repeat(101) },
      { name: 'a\u0000b' },
      { name: 'a\nb' },
      { email: `${'a'.repeat(250)}@example.test` },
    ]) {
      expect((await signUpWith(extra)).status, JSON.stringify(extra).slice(0, 40)).toBe(400);
    }
    expect(await db.select().from(users)).toHaveLength(0);
    expect((await signUpWith({ image: 'javascript:alert(1)' })).status).toBe(200);
    const [user] = await db.select().from(users);
    expect(user.image).toBeNull();
  });

  it('prüft Name und Bild auch beim Ändern des Kontos', async () => {
    const { cookie, userId } = await signUp(app);
    const update = (body: object) =>
      post('/api/v1/auth/update-user').set('Cookie', cookie).send(body);
    for (const name of ['', 'x'.repeat(101), 'a\u0000b', 'a\r\nb', 5]) {
      expect((await update({ name })).status, String(name).slice(0, 20)).toBe(400);
    }
    expect((await update({ image: 'javascript:alert(1)' })).status).toBe(200);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user).toMatchObject({ name: 'Test Person', image: null });
  });

  it('beendet beim Passwortwechsel alle anderen Sitzungen', async () => {
    const { cookie, email } = await signUp(app);
    const other = cookieFrom(
      await post('/api/v1/auth/sign-in/email').send({ email, password: PASSWORD })
    );
    const response = await post('/api/v1/auth/change-password')
      .set('Cookie', cookie)
      .send({ currentPassword: PASSWORD, newPassword: `${PASSWORD}-neu` });
    expect(response.status).toBe(200);
    expect((await get('/api/v1/me', other)).status).toBe(401);
    expect((await get('/api/v1/me', cookie)).status).toBe(401);
    expect((await get('/api/v1/me', cookieFrom(response))).status).toBe(200);
  });

  it('begrenzt das Raten des alten Passworts beim Passwortwechsel', async () => {
    const limited = createApp({ signInLimit: 2 });
    const { cookie } = await signUp(limited);
    const guess = () =>
      post('/api/v1/auth/change-password', limited)
        .set('Cookie', cookie)
        .send({ currentPassword: 'ganz-falsch-123', newPassword: PASSWORD });
    expect((await guess()).status).toBe(400);
    expect((await guess()).status).toBe(400);
    expect((await guess()).status).toBe(429);
  });

  it('schreibt bei Datenbankfehlern keine Sitzungstokens oder Eingaben ins Log', async () => {
    const { cookie, email } = await signUp(app);
    const token = decodeURIComponent(cookie.split('session_token=')[1]).split('.')[0];
    const lines: string[] = [];
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(inspect(args, { depth: 6, breakLength: Infinity }));
      })
    );
    const broken = vi.spyOn(pool, 'query').mockImplementation(() => {
      throw new Error('Verbindung weg');
    });
    try {
      expect((await get('/api/v1/me', cookie)).status).toBe(500);
      expect((await get('/api/v1/auth/get-session', cookie)).status).toBe(500);
      await post('/api/v1/auth/sign-in/email').send({ email, password: PASSWORD });
    } finally {
      broken.mockRestore();
      spies.forEach((spy) => spy.mockRestore());
    }
    const log = lines.join('\n');
    expect(log).toContain('Verbindung weg');
    expect(log).not.toContain(token);
    expect(log).not.toContain(email);
  });
});

describe('Berechtigungen und Herkunft', () => {
  const unknown = '00000000-0000-0000-0000-000000000000';
  const routes: ['get' | 'post' | 'patch', string][] = [
    ['get', '/me'],
    ['post', '/orders/upload'],
    ['get', '/orders'],
    ['get', `/orders/${unknown}`],
    ['post', `/orders/${unknown}/submit`],
    ['patch', `/orders/${unknown}/status`],
    ['get', `/orders/${unknown}/download`],
    ['get', '/operator/orders'],
    ['get', '/admin/users'],
    ['patch', `/admin/users/${unknown}`],
  ];
  const call = (method: 'get' | 'post' | 'patch', url: string, cookie = '') =>
    request(app)[method](`/api/v1${url}`).set('Origin', ORIGIN).set('Cookie', cookie);

  it('verlangt auf jeder Route eine Anmeldung und sperrt gesperrte Konten überall aus', async () => {
    const { cookie, userId } = await signUp(app);
    await db.update(users).set({ banned: true }).where(eq(users.id, userId));
    for (const [method, url] of routes) {
      expect((await call(method, url)).status, url).toBe(401);
      expect((await call(method, url, cookie)).status, url).toBe(403);
    }
  });

  it('versteckt fremde Aufträge vor anderen Kunden', async () => {
    const owner = await signUp(app);
    const stranger = await signUp(app);
    const id: string = (await upload(owner.cookie)).body.data.id;
    for (const url of [`/orders/${id}`, `/orders/${id}/download`]) {
      expect((await call('get', url, stranger.cookie)).status, url).toBe(404);
    }
    const submitted = await call('post', `/orders/${id}/submit`, stranger.cookie).send({
      material: 'PLA',
      quantity: 1,
    });
    expect(submitted.status).toBe(404);
    expect((await get('/api/v1/orders', stranger.cookie)).body.data).toEqual([]);
  });

  it('wendet einen Rollenwechsel sofort auf die offene Sitzung an', async () => {
    const { cookie, userId } = await signUp(app);
    await makeRole(userId, 'admin');
    expect((await get('/api/v1/admin/users', cookie)).status).toBe(200);
    await makeRole(userId, 'customer');
    expect((await get('/api/v1/admin/users', cookie)).status).toBe(403);
  });

  it('nimmt keine Uploads von fremden Seiten an', async () => {
    const { cookie } = await signUp(app);
    for (const origin of ['https://boese.example.test', 'null', 'http://localhost:3001']) {
      const response = await upload(cookie).set('Origin', origin);
      expect(response.status, origin).toBe(403);
    }
  });

  it('lässt X-Forwarded-For ohne Proxy das Limit nicht umgehen', async () => {
    const limited = createApp({ signUpLimit: 1 });
    const statuses: number[] = [];
    for (const ip of ['198.51.100.1', '198.51.100.2']) {
      const response = await post('/api/v1/auth/sign-up/email', limited)
        .set('X-Forwarded-For', ip)
        .send({ name: 'Test', email: `${ip}@example.test`, password: PASSWORD });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([200, 429]);
  });

  it('zählt hinter einem Proxy IPv6-Adressen eines Netzes gemeinsam', async () => {
    const limited = createApp({ signUpLimit: 1 });
    limited.set('trust proxy', 1);
    const statuses: number[] = [];
    // Adressen aus dem Dokumentationsbereich
    for (const ip of ['2001:db8:1:1::1', '2001:db8:1:2::2', '2001:db8:ffff::1']) {
      const response = await post('/api/v1/auth/sign-up/email', limited)
        .set('X-Forwarded-For', ip)
        .send({ name: 'Test', email: `n${statuses.length}@example.test`, password: PASSWORD });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([200, 429, 200]);
  });
});

describe('Eingaben', () => {
  it('antwortet auf kaputte Adressen mit 400 statt 500', async () => {
    const { cookie } = await signUp(app);
    for (const url of ['/orders/%', '/orders/%c0%ae', '/files/%', '/admin/users/%']) {
      const method = url.startsWith('/admin') ? 'patch' : 'get';
      const response = await request(app)[method](`/api/v1${url}`).set('Origin', ORIGIN).set('Cookie', cookie);
      expect(response.status, url).toBe(400);
      expect(response.body.error.code).toBe('BAD_REQUEST');
    }
  });
});

describe('Abgebrochene Anfragen', () => {
  it('füllen das Log nicht mit Stacktraces, echte Fehler bleiben sichtbar', async () => {
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const route of ['sign-in/email', 'sign-up/email']) {
        const socket = connect(port, '127.0.0.1');
        const arrived = new Promise((resolve) => server.once('request', resolve));
        socket.write(
          `POST /api/v1/auth/${route} HTTP/1.1\r\nHost: localhost\r\nOrigin: ${ORIGIN}\r\n` +
            'Content-Type: application/json\r\nContent-Length: 500\r\n\r\n{"email":"a'
        );
        await arrived;
        socket.destroy();
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(errors).not.toHaveBeenCalled();

      vi.spyOn(pool, 'query').mockImplementationOnce(() => {
        throw new Error('Verbindung weg');
      });
      await post('/api/v1/auth/sign-in/email').send({ email: 'a@example.test', password: PASSWORD });
      expect(errors).toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      server.closeAllConnections();
      server.close();
    }
  });
});
