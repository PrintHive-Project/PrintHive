// Verhalten unter Last: Betreiber-Liste, Passwort-Hashing, gleichzeitige Uploads
import { readdir } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { auth } from '../src/auth/auth';
import { config } from '../src/config';
import { db, pool } from '../src/db/client';
import { listOperatorOrders } from '../src/services/orders';
import { ORIGIN, PASSWORD, resetDb, signUp } from './helpers';

// Zählt die echten Berechnungen und kann sie anhalten
const scrypt = vi.hoisted(() => ({
  active: 0,
  max: 0,
  calls: 0,
  fail: false,
  gate: Promise.resolve() as Promise<void>,
}));
vi.mock('better-auth/crypto', async (importOriginal) => {
  const original = await importOriginal<typeof import('better-auth/crypto')>();
  async function counted<T>(work: () => Promise<T>): Promise<T> {
    scrypt.calls += 1;
    scrypt.active += 1;
    scrypt.max = Math.max(scrypt.max, scrypt.active);
    try {
      await scrypt.gate;
      if (scrypt.fail) throw new Error('scrypt kaputt');
      return await work();
    } finally {
      scrypt.active -= 1;
    }
  }
  return {
    ...original,
    hashPassword: (password: string) => counted(() => original.hashPassword(password)),
    verifyPassword: (data: { hash: string; password: string }) =>
      counted(() => original.verifyPassword(data)),
  };
});

const app = createApp({ signUpLimit: 1000, signInLimit: 1000, uploadLimit: 1000 });

beforeEach(async () => {
  await resetDb();
  Object.assign(scrypt, { max: 0, calls: 0, fail: false, gate: Promise.resolve() });
});

afterAll(async () => {
  await pool.end();
});

function signIn(email: string, password = PASSWORD) {
  return request(app)
    .post('/api/v1/auth/sign-in/email')
    .set('Origin', ORIGIN)
    .send({ email, password });
}

function holdGate(): () => void {
  let open = () => {};
  scrypt.gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return open;
}

describe('Betreiber-Liste', () => {
  it('holt die Seite über den Index und behält Reihenfolge und Inhalt', async () => {
    const { userId } = await signUp(app);
    await db.execute(sql`
      insert into orders (user_id, file_name, file_size_bytes, file_key, material, status, created_at)
      select ${userId}, 'm' || g || '.stl', 1, g || '.stl', 'PLA',
             (array['SUBMITTED','PRINTING','DONE','REJECTED','ARCHIVED','DRAFT'])[1 + g % 6]::order_status,
             timestamptz '2026-01-01' + (g / 3) * interval '1 minute'
      from generate_series(1, 6000) g`);
    await db.execute(sql`analyze`);

    for (const status of [undefined, 'ARCHIVED'] as const) {
      const expected = await db.execute<{ id: string }>(sql`
        select id from orders
        where ${status ? sql`status = ${status}` : sql`status not in ('DRAFT', 'ARCHIVED')`}
        order by created_at, id limit 50 offset 100`);
      const spy = vi.spyOn(pool, 'query');
      const page = await listOperatorOrders(status, 3);
      const calls = spy.mock.calls as unknown as [{ text: string }, unknown[]][];
      const [query, params] = calls.find(([config]) => config.text.includes('"users"'))!;
      spy.mockRestore();

      expect(page.items.map((item) => item.id)).toEqual(expected.rows.map((row) => row.id));
      expect(page.items[0].customer.id).toBe(userId);
      const explained = await pool.query(`explain (format json) ${query.text}`, params);
      const plan = JSON.stringify(explained.rows[0]['QUERY PLAN']);
      expect(plan).toContain(
        status ? 'orders_status_created_at_id_idx' : 'orders_open_created_at_id_idx'
      );
      expect(plan).not.toMatch(/"Seq Scan","[^}]*"Relation Name":"orders"/);
    }
  });
});

describe('Passwort-Hashing', () => {
  it('rechnet höchstens zweimal gleichzeitig, auch bei unbekannter E-Mail', async () => {
    const { email } = await signUp(app);
    scrypt.calls = 0;
    const responses = await Promise.all([
      signIn(email),
      signIn(email),
      signIn(email),
      signIn('gibt-es-nicht@example.test'),
      signIn('auch-nicht@example.test'),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 401, 401]);
    // Gleiche Arbeit für bekannte und unbekannte Adressen
    expect(scrypt.calls).toBe(5);
    expect(scrypt.max).toBe(2);
  });

  it('gibt den Platz auch nach Fehlern wieder frei', async () => {
    const { email } = await signUp(app);
    scrypt.fail = true;
    const failed = await Promise.all([signIn(email), signIn(email), signIn(email)]);
    expect(failed.every((response) => response.status === 500)).toBe(true);
    scrypt.fail = false;
    expect((await signIn(email).timeout(5000)).status).toBe(200);
  });

  it('antwortet bei voller Warteliste mit 503 BUSY, egal ob es die E-Mail gibt', async () => {
    const { email } = await signUp(app);
    const password = auth.options.emailAndPassword.password;
    const open = holdGate();
    // 2 rechnen, 200 warten
    const waiting = Array.from({ length: 202 }, () => password.hash(PASSWORD));
    try {
      for (const address of [email, 'gibt-es-nicht@example.test']) {
        const response = await signIn(address).timeout(5000);
        expect(response.status).toBe(503);
        expect(response.body).toMatchObject({ success: false, error: { code: 'BUSY' } });
        expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
      }
    } finally {
      open();
    }
    await Promise.all(waiting);
    expect((await signIn(email)).status).toBe(200);
  }, 120_000);
});

const BOUNDARY = 'grenze';
const HEAD = `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="a.stl"\r\n\r\n`;

async function tempFiles(): Promise<number> {
  return (await readdir(path.join(config.uploadDir, 'tmp')).catch(() => [])).length;
}

describe('gleichzeitige Uploads', () => {
  it('gibt den Platz bei frühen Absagen sofort frei, auch wenn der Body nie fertig wird', async () => {
    const small = createApp({ signUpLimit: 1000, uploadLimit: 1000, maxUploadBytes: 1000 });
    const server = small.listen(0);
    const { port } = server.address() as AddressInfo;
    const { cookie } = await signUp(small);
    const held: http.ClientRequest[] = [];
    // Content-Length über der Grenze, gesendet wird nur der Anfang
    const tooLargeStatus = () =>
      new Promise<number>((resolve, reject) => {
        const req = http.request({
          port,
          method: 'POST',
          path: '/api/v1/orders/upload',
          headers: {
            origin: ORIGIN,
            cookie,
            'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
            'content-length': 1_000_000,
          },
        });
        held.push(req);
        req.on('response', (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
        req.write(HEAD);
      });
    try {
      for (let i = 0; i < 3; i += 1) expect(await tooLargeStatus()).toBe(413);
      const fourth = await request(server)
        .post('/api/v1/orders/upload')
        .set('Origin', ORIGIN)
        .set('Cookie', cookie)
        .attach('file', Buffer.from('kein Modell'), 'kaputt.stl')
        .timeout(20_000);
      expect(fourth.status).toBe(422);
    } finally {
      held.forEach((req) => req.destroy());
      server.closeAllConnections();
      server.close();
    }
  }, 60_000);

  it('erlaubt 3 je Benutzer und gibt Plätze nach Abbruch und Fehler frei', async () => {
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const first = await signUp(app);
    const second = await signUp(app);
    const before = await tempFiles();

    // Bleibt offen, bis der Test abbricht
    const open = (cookie: string) => {
      const req = http.request({
        port,
        method: 'POST',
        path: '/api/v1/orders/upload',
        headers: {
          origin: ORIGIN,
          cookie,
          'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
          'content-length': 100_000,
        },
      });
      req.on('error', () => {});
      req.write(`${HEAD}solid`);
      return req;
    };
    // Kaputtes Modell: wird geprüft und mit 422 abgelehnt
    const broken = (cookie: string) =>
      request(server)
        .post('/api/v1/orders/upload')
        .set('Origin', ORIGIN)
        .set('Cookie', cookie)
        .attach('file', Buffer.from('kein Modell'), 'kaputt.stl')
        .timeout(20_000);

    const held = [open(first.cookie), open(first.cookie), open(first.cookie)];
    try {
      await vi.waitFor(async () => expect((await tempFiles()) - before).toBe(3), 5000);
      const fourth = await broken(first.cookie);
      expect(fourth.status).toBe(429);
      expect(fourth.body.error.code).toBe('RATE_LIMITED');
      // Andere Benutzer sind nicht betroffen
      expect((await broken(second.cookie)).status).toBe(422);

      held.pop()!.destroy();
      await vi.waitFor(async () => expect((await broken(first.cookie)).status).toBe(422), 5000);
      // Fehlerantworten geben den Platz ebenfalls frei
      for (let i = 0; i < 4; i += 1) expect((await broken(first.cookie)).status).toBe(422);
    } finally {
      held.forEach((req) => req.destroy());
      server.closeAllConnections();
      server.close();
    }
  }, 60_000);
});
