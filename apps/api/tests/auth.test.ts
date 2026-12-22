import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq, sql } from 'drizzle-orm';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { requireAuth, requireRole } from '../src/auth/middleware';
import { db, pool } from '../src/db/client';
import { users } from '../src/db/schema';
import { errorHandler } from '../src/http';
import { ORIGIN, PASSWORD, cookieFrom, makeRole, resetDb, signUp } from './helpers';

const app = createApp();

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await pool.end();
});

function post(path: string, target = app) {
  return request(target).post(path).set('Origin', ORIGIN);
}

function signIn(email: string, password = PASSWORD, target = app) {
  return post('/api/v1/auth/sign-in/email', target).send({ email, password });
}

function me(cookie: string) {
  return request(app).get('/api/v1/me').set('Cookie', cookie);
}

async function ban(userId: string, banExpires: Date | null = null): Promise<void> {
  await db.update(users).set({ banned: true, banExpires }).where(eq(users.id, userId));
}

describe('Registrierung und Anmeldung', () => {
  it('registriert und liefert den eigenen Benutzer', async () => {
    const { cookie, userId, email } = await signUp(app);
    const response = await me(cookie);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      data: {
        id: userId,
        email,
        name: 'Test Person',
        role: 'customer',
        createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      },
    });
  });

  it('meldet mit richtigem Passwort an', async () => {
    const { email } = await signUp(app);
    const response = await signIn(email);
    expect(response.status).toBe(200);
    expect((await me(cookieFrom(response))).status).toBe(200);
  });

  it('lehnt ein falsches Passwort mit 401 ab', async () => {
    const { email } = await signUp(app);
    const response = await signIn(email, 'ganz-falsch-123');
    expect(response.status).toBe(401);
    expect(cookieFrom(response)).toBe('');
  });

  it('lehnt zu kurze und zu lange Passwörter ab', async () => {
    for (const password of ['1234567', 'x'.repeat(129)]) {
      const response = await post('/api/v1/auth/sign-up/email').send({
        name: 'Test',
        email: 'kurz@example.test',
        password,
      });
      expect(response.status).toBe(400);
    }
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it('macht die Sitzung beim Abmelden ungültig', async () => {
    const { cookie } = await signUp(app);
    const response = await post('/api/v1/auth/sign-out').set('Cookie', cookie).send({});
    expect(response.status).toBe(200);
    expect((await me(cookie)).status).toBe(401);
  });

  it('verlangt für me eine Anmeldung', async () => {
    const response = await request(app).get('/api/v1/me');
    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ success: false, error: { code: 'UNAUTHENTICATED' } });
  });

  it('speichert kein Passwort im Klartext (/Q20/)', async () => {
    const { email } = await signUp(app);
    await signIn(email);
    const tables = await db.execute<{ tablename: string }>(
      sql`select tablename from pg_tables where schemaname = 'public'`
    );
    expect(tables.rows.length).toBeGreaterThanOrEqual(7);
    for (const { tablename } of tables.rows) {
      const rows = await db.execute<{ row: string }>(
        sql`select row_to_json(t)::text as row from ${sql.identifier(tablename)} t`
      );
      for (const { row } of rows.rows) {
        expect(row).not.toContain(PASSWORD);
      }
    }
    const hashes = await db.execute<{ password: string }>(sql`select password from accounts`);
    expect(hashes.rows).toHaveLength(1);
    expect(hashes.rows[0].password.length).toBeGreaterThan(60);
  });
});

describe('Rollen und Sperren', () => {
  it('lässt sich Rolle und Sperre beim Registrieren nicht setzen', async () => {
    for (const extra of [{ role: 'admin' }, { banned: true }]) {
      await post('/api/v1/auth/sign-up/email').send({
        name: 'Test',
        email: 'boese@example.test',
        password: PASSWORD,
        ...extra,
      });
      const rows = await db.select().from(users);
      expect(rows.every((user) => user.role === 'customer' && !user.banned)).toBe(true);
    }
  });

  it('lässt sich die Rolle nicht nachträglich ändern', async () => {
    const { cookie, userId } = await signUp(app);
    await post('/api/v1/auth/update-user').set('Cookie', cookie).send({ role: 'admin' });
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user.role).toBe('customer');
  });

  it('lässt ein gesperrtes Konto nicht anmelden', async () => {
    const { userId, email } = await signUp(app);
    await ban(userId);
    const response = await signIn(email);
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('ACCOUNT_LOCKED');
    expect(cookieFrom(response)).not.toContain('session_token=');
  });

  it('sperrt auch eine bestehende Sitzung aus', async () => {
    const { cookie, userId } = await signUp(app);
    await ban(userId, new Date(Date.now() + 60_000));
    const response = await me(cookie);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('beachtet eine abgelaufene Sperre nicht', async () => {
    const { cookie, userId, email } = await signUp(app);
    await ban(userId, new Date(Date.now() - 60_000));
    expect((await me(cookie)).status).toBe(200);
    expect((await signIn(email)).status).toBe(200);
  });

  it('prüft die Rolle mit requireRole', async () => {
    const probe = express();
    probe.get('/nur-admin', requireAuth, requireRole('admin'), (_req, res) => {
      res.json({ ok: true });
    });
    probe.use(errorHandler);
    const { cookie, userId } = await signUp(app);

    const denied = await request(probe).get('/nur-admin').set('Cookie', cookie);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');

    await makeRole(userId, 'admin');
    const allowed = await request(probe).get('/nur-admin').set('Cookie', cookie);
    expect(allowed.status).toBe(200);
  });
});

describe('Cookies, Herkunft und Rate-Limit', () => {
  it('setzt das Cookie mit HttpOnly und SameSite=Lax', async () => {
    const response = await post('/api/v1/auth/sign-up/email').send({
      name: 'Test',
      email: 'cookie@example.test',
      password: PASSWORD,
    });
    const lines: unknown = response.headers['set-cookie'];
    const session = (Array.isArray(lines) ? lines : [])
      .map(String)
      .find((line) => line.includes('session_token='));
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(session).not.toMatch(/Secure/i);
  });

  it('setzt das Cookie in production zusätzlich mit Secure', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    const { createApp: createProductionApp } = await import('../src/app.js');
    const { pool: productionPool } = await import('../src/db/client.js');
    try {
      const response = await post('/api/v1/auth/sign-up/email', createProductionApp()).send({
        name: 'Test',
        email: 'secure@example.test',
        password: PASSWORD,
      });
      expect(response.status).toBe(200);
      const lines: unknown = response.headers['set-cookie'];
      expect(String(lines)).toMatch(/__Secure-[^;]*session_token=/);
      expect(String(lines)).toMatch(/; Secure/i);
    } finally {
      await productionPool.end();
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('lehnt schreibende Anfragen fremder Herkunft mit 403 ab', async () => {
    for (const origin of ['https://boese.example.test', 'null']) {
      const response = await request(app)
        .post('/api/v1/auth/sign-up/email')
        .set('Origin', origin)
        .send({ name: 'Test', email: 'fremd@example.test', password: PASSWORD });
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    }
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it('erlaubt CORS nur für die Web-Herkunft', async () => {
    const own = await request(app).options('/api/v1/me').set('Origin', ORIGIN);
    expect(own.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(own.headers['access-control-allow-credentials']).toBe('true');
    const foreign = await request(app)
      .options('/api/v1/me')
      .set('Origin', 'https://boese.example.test');
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('begrenzt fehlgeschlagene Anmeldungen, erfolgreiche zählen nicht', async () => {
    const limited = createApp({ signInLimit: 2 });
    const { email } = await signUp(limited);
    for (let i = 0; i < 3; i += 1) {
      expect((await signIn(email, PASSWORD, limited)).status).toBe(200);
    }
    for (let i = 0; i < 2; i += 1) {
      expect((await signIn(email, 'ganz-falsch-123', limited)).status).toBe(401);
    }
    const response = await signIn(email, PASSWORD, limited);
    expect(response.status).toBe(429);
    expect(response.body).toMatchObject({ success: false, error: { code: 'RATE_LIMITED' } });
  });

  it('begrenzt Registrierungen', async () => {
    const limited = createApp({ signUpLimit: 2 });
    await signUp(limited);
    await signUp(limited);
    const response = await post('/api/v1/auth/sign-up/email', limited).send({
      name: 'Test',
      email: 'dritte@example.test',
      password: PASSWORD,
    });
    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe('RATE_LIMITED');
  });

  it('lässt das Rate-Limit nicht durch andere Schreibweisen umgehen', async () => {
    const limited = createApp({ signInLimit: 1 });
    const { email } = await signUp(limited);
    expect((await signIn(email, 'ganz-falsch-123', limited)).status).toBe(401);
    for (const path of [
      '/API/V1/AUTH/SIGN-IN/email',
      '/api/v1/auth//sign-in/email',
      '/api/v1/auth/sign%2Din/email',
      '/api/v1/auth/x/../sign-in/email',
      '/api/v1/auth/x/%2e%2e/sign-in/email',
      '/api/v1/auth/sign-in\\email',
      '/api/v1/auth/sign-in/email/',
    ]) {
      const response = await post(path, limited).send({ email, password: PASSWORD });
      expect(response.status, path).not.toBe(200);
    }
  });

  it('lässt das Rate-Limit nicht über Host oder X-Forwarded-Proto umgehen', async () => {
    const limited = createApp({ signInLimit: 1 });
    const { email } = await signUp(limited);
    expect((await signIn(email, 'ganz-falsch-123', limited)).status).toBe(401);
    const forged = 'localhost/api/v1/auth/sign-in/email#';
    for (const [header, value] of [
      ['Host', forged],
      ['X-Forwarded-Proto', `http://${forged}`],
    ]) {
      const response = await post('/api/v1/auth/ok', limited)
        .set(header, value)
        .send({ email, password: PASSWORD });
      expect(response.status, header).not.toBe(200);
      expect(cookieFrom(response), header).toBe('');
    }
  });
});

describe('Grenzen der Auth-Routen', () => {
  // Direkt ueber node:http, weil supertest Pfad und Laengenangabe anpasst
  async function raw(
    path: string,
    headers: IncomingHttpHeaders,
    chunks: string[]
  ): Promise<{ status: number; body: string }> {
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    try {
      return await new Promise((resolve, reject) => {
        const req = httpRequest({ port, path, method: 'POST', headers }, (res) => {
          let body = '';
          res.on('data', (chunk: Buffer) => (body += chunk.toString()));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        });
        req.on('error', reject);
        chunks.forEach((chunk) => req.write(chunk));
        req.end();
      });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }

  it('lehnt mehr als 100 KB mit 413 ab', async () => {
    const response = await post('/api/v1/auth/sign-up/email').send({
      name: 'x'.repeat(101 * 1024),
      email: 'gross@example.test',
      password: PASSWORD,
    });
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it('verlangt eine Längenangabe (411)', async () => {
    const response = await raw(
      '/api/v1/auth/sign-up/email',
      { origin: ORIGIN, 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      ['{"name":"x"}']
    );
    expect(response.status).toBe(411);
    expect(response.body).toContain('LENGTH_REQUIRED');
  });

  it('antwortet auf ein absolutes Request-Target mit 404 statt 500', async () => {
    const response = await raw('http://boese.example.test/api/v1/auth/ok', {}, []);
    expect(response.status).toBe(404);
    expect(response.body).toContain('NOT_FOUND');
  });
});
