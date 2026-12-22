import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { db, pool } from '../../src/db/client';
import { accounts, orders, users } from '../../src/db/schema';
import { ORIGIN, PASSWORD, cookieFrom, makeRole, resetDb, signUp } from '../helpers';

const app = createApp();

beforeEach(resetDb);
afterAll(async () => {
  await pool.end();
});

const register = (email: string, name = 'Test Person') =>
  request(app)
    .post('/api/v1/auth/sign-up/email')
    .set('Origin', ORIGIN)
    .send({ name, email, password: PASSWORD });

const signIn = (email: string) =>
  request(app)
    .post('/api/v1/auth/sign-in/email')
    .set('Origin', ORIGIN)
    .send({ email, password: PASSWORD });

async function newAdmin() {
  const person = await signUp(app);
  await makeRole(person.userId, 'admin');
  return person;
}

const patch = (cookie: string, id: string, body: object) =>
  request(app)
    .patch(`/api/v1/admin/users/${id}`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .send(body);

describe('Konten', () => {
  it('nimmt dieselbe E-Mail in anderer Schreibweise nicht ein zweites Mal', async () => {
    const email = `${randomUUID()}@example.test`;
    expect((await register(email)).status).toBe(200);
    const again = await register(email.toUpperCase());
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(again.status).toBeLessThan(500);
    expect((await signIn(email.toUpperCase())).status).toBe(200);
  });

  it('legt bei gleichzeitiger Registrierung genau ein Konto an', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (let round = 0; round < 3; round += 1) {
      const email = `${randomUUID()}@example.test`;
      const responses = await Promise.all([register(email), register(email)]);
      const statuses = responses.map((response) => response.status).sort();
      expect(statuses[0]).toBe(200);
      expect(statuses[1]).toBeGreaterThanOrEqual(400);
      expect(statuses[1]).toBeLessThan(500);
      const rows = await db.select().from(users).where(eq(users.email, email));
      expect(rows).toHaveLength(1);
      expect(await db.select().from(accounts).where(eq(accounts.userId, rows[0].id))).toHaveLength(1);
    }
    log.mockRestore();
  });

  it('erlaubt 100 Zeichen im Namen und speichert HTML als Text', async () => {
    const long = await register('lang@example.test', 'ä'.repeat(100));
    expect(long.status).toBe(200);
    expect((await register('zulang@example.test', 'ä'.repeat(101))).status).toBe(400);
    const html = await register('html@example.test', '<img src=x onerror=alert(1)>');
    expect(html.body.user.name).toBe('<img src=x onerror=alert(1)>');
    expect(html.headers['content-type']).toContain('application/json');
  });

  it('antwortet auf NUL in Anmeldedaten ohne Serverfehler', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const response of [
      await register('a\u0000@example.test'),
      await signIn('a\u0000@example.test'),
    ]) {
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    }
    log.mockRestore();
  });

  it('sucht Backslash, Umlaute und LIKE-Zeichen wörtlich', async () => {
    const admin = await newAdmin();
    await register('eins@example.test', 'Jürgen \\ Öz');
    await register('zwei@example.test', 'Fünf % von _x');
    const search = async (text: string) =>
      (
        await request(app)
          .get('/api/v1/admin/users')
          .query({ search: text })
          .set('Cookie', admin.cookie)
      ).body.data.items.map((item: { email: string }) => item.email);
    expect(await search('\\')).toEqual(['eins@example.test']);
    expect(await search('jürgen')).toEqual(['eins@example.test']);
    expect(await search('%')).toEqual(['zwei@example.test']);
    expect(await search('_x')).toEqual(['zwei@example.test']);
    expect(await search('100%_\\')).toEqual([]);
  });

  it('lässt von zwei Admins, die sich gleichzeitig herabstufen, genau einen übrig', async () => {
    for (let round = 0; round < 3; round += 1) {
      await resetDb();
      const [first, second] = await Promise.all([newAdmin(), newAdmin()]);
      const responses = await Promise.all([
        patch(first.cookie, second.userId, { role: 'customer' }),
        patch(second.cookie, first.userId, { role: 'customer' }),
      ]);
      // Der Verlierer scheitert je nach Zeitpunkt an requireRole (403) oder LAST_ADMIN (409)
      const [won, lost] = responses.map((response) => response.status).sort();
      expect(won).toBe(200);
      expect([403, 409]).toContain(lost);
      expect(await db.select().from(users).where(eq(users.role, 'admin'))).toHaveLength(1);
    }
  });

  it('lässt ein entsperrtes Konto wieder anmelden, die alte Sitzung bleibt ungültig', async () => {
    const admin = await newAdmin();
    const person = await signUp(app);
    // Auftraege bleiben beim Sperren erhalten
    await db
      .insert(orders)
      .values({ userId: person.userId, fileName: 'a.stl', fileSizeBytes: 1, fileKey: 'a.stl' });
    expect((await patch(admin.cookie, person.userId, { banned: true })).status).toBe(200);
    expect((await signIn(person.email)).status).toBe(403);
    expect((await patch(admin.cookie, person.userId, { banned: false })).status).toBe(200);
    const again = await signIn(person.email);
    expect(again.status).toBe(200);
    const me = (cookie: string) => request(app).get('/api/v1/me').set('Cookie', cookie);
    expect((await me(cookieFrom(again))).status).toBe(200);
    expect((await me(person.cookie)).status).toBe(401);
    expect(await db.select().from(orders)).toHaveLength(1);
  });
});
