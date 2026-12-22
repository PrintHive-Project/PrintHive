import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { UserRole } from '@printhive/shared-types';
import { createApp } from '../src/app';
import { db, pool } from '../src/db/client';
import { sessions, users } from '../src/db/schema';
import { setRoleByEmail, updateUser } from '../src/services/users';
import { ORIGIN, PASSWORD, cookieFrom, makeRole, resetDb, signUp } from './helpers';

// Viele Testkonten: die Grenzen selbst prueft auth.test.ts
const app = createApp({ signUpLimit: 1000, signInLimit: 1000 });

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await pool.end();
});

async function person(role: UserRole = 'customer', email?: string) {
  const created = await signUp(app, email);
  if (role !== 'customer') await makeRole(created.userId, role);
  return created;
}

function list(cookie: string, query = '') {
  return request(app).get(`/api/v1/admin/users${query}`).set('Cookie', cookie);
}

function patch(cookie: string, id: string, body: object) {
  return request(app)
    .patch(`/api/v1/admin/users/${id}`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .send(body);
}

function authPost(path: string, cookie: string, body: object) {
  return request(app)
    .post(`/api/v1/auth/${path}`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .send(body);
}

const me = (cookie: string) => request(app).get('/api/v1/me').set('Cookie', cookie);
const signIn = (email: string, password = PASSWORD) =>
  authPost('sign-in/email', '', { email, password });

async function userRow(id: string) {
  const [user] = await db.select().from(users).where(eq(users.id, id));
  return user;
}

const sessionsOf = (id: string) => db.select().from(sessions).where(eq(sessions.userId, id));

async function activeAdmins(): Promise<number> {
  const rows = await db.select().from(users).where(eq(users.role, 'admin'));
  return rows.filter((user) => !user.banned).length;
}

describe('Berechtigungen der Admin-Routen', () => {
  it('lässt Gäste, Kunden und Betreiber nicht hinein', async () => {
    const target = await person();
    const customer = await person();
    const operator = await person('operator');
    for (const [cookie, status] of [
      ['', 401],
      [customer.cookie, 403],
      [target.cookie, 403],
      [operator.cookie, 403],
    ] as const) {
      expect((await list(cookie)).status).toBe(status);
      for (const id of [target.userId, customer.userId, operator.userId, 'gibt-es-nicht']) {
        expect((await patch(cookie, id, { role: 'admin' })).status).toBe(status);
        expect((await patch(cookie, id, { banned: true })).status).toBe(status);
      }
    }
    expect(await activeAdmins()).toBe(0);
    expect((await userRow(target.userId)).banned).toBe(false);
    expect((await sessionsOf(target.userId)).length).toBe(1);
  });

  it('lässt Admins hinein', async () => {
    const admin = await person('admin');
    const target = await person();
    expect((await list(admin.cookie)).status).toBe(200);
    expect((await patch(admin.cookie, target.userId, { role: 'operator' })).status).toBe(200);
  });

  it('lehnt Änderungen von fremder Herkunft ab', async () => {
    const admin = await person('admin');
    const target = await person();
    const response = await request(app)
      .patch(`/api/v1/admin/users/${target.userId}`)
      .set('Origin', 'https://boese.example.test')
      .set('Cookie', admin.cookie)
      .send({ role: 'admin' });
    expect(response.status).toBe(403);
    expect((await userRow(target.userId)).role).toBe('customer');
  });
});

describe('Benutzerliste (/F90/)', () => {
  it('liefert nur die vorgesehenen Felder', async () => {
    const admin = await person('admin', 'chef@example.test');
    const response = await list(admin.cookie);
    expect(response.body.data).toEqual({
      page: 1,
      pageSize: 50,
      total: 1,
      items: [
        {
          id: admin.userId,
          email: 'chef@example.test',
          name: 'Test Person',
          role: 'admin',
          createdAt: expect.any(String),
          banned: false,
        },
      ],
    });
  });

  it('sucht in Name und E-Mail, LIKE-Zeichen zählen wörtlich', async () => {
    const admin = await person('admin', 'chef@example.test');
    await person('customer', 'a_b@example.test');
    await person('customer', 'axb@example.test');
    const percent = await person('customer', 'prozent@example.test');
    await db.update(users).set({ name: '100% Müller \\ Co' }).where(eq(users.id, percent.userId));
    const found = async (search: string) => {
      const response = await list(admin.cookie, `?search=${encodeURIComponent(search)}`);
      return response.body.data.items.map((user: { email: string }) => user.email).sort();
    };
    expect(await found('a_b')).toEqual(['a_b@example.test']);
    expect(await found('%')).toEqual(['prozent@example.test']);
    expect(await found('\\')).toEqual(['prozent@example.test']);
    // Gross/klein bei Umlauten haengt von der DB-Locale ab, deshalb hier nur ASCII-Buchstaben variiert
    expect(await found('MüLLER')).toEqual(['prozent@example.test']);
    expect(await found('CHEF@')).toEqual(['chef@example.test']);
    expect(await found('')).toHaveLength(4);
  });

  it('blättert in Seiten zu 50', async () => {
    const admin = await person('admin');
    await db.insert(users).values(
      Array.from({ length: 50 }, (_, index) => ({
        id: randomUUID(),
        name: `Z ${index}`,
        email: `z${index}@example.test`,
      }))
    );
    expect((await list(admin.cookie)).body.data.items).toHaveLength(50);
    const second = (await list(admin.cookie, '?page=2')).body.data;
    expect(second.items).toHaveLength(1);
    expect(second.total).toBe(51);
  });

  it('lehnt ungültige Parameter ab', async () => {
    const admin = await person('admin');
    for (const query of ['?page=-1', `?search=${'x'.repeat(101)}`, '?search=%00', '?role=admin']) {
      expect((await list(admin.cookie, query)).status, query).toBe(400);
    }
  });
});

describe('Rolle und Sperre', () => {
  it('ändert die Rolle mit sofortiger Wirkung', async () => {
    const admin = await person('admin');
    const target = await person();
    const operatorList = () =>
      request(app).get('/api/v1/operator/orders').set('Cookie', target.cookie);

    expect((await operatorList()).status).toBe(403);
    const response = await patch(admin.cookie, target.userId, { role: 'operator' });
    expect(response.body.data).toMatchObject({ id: target.userId, role: 'operator' });
    expect((await operatorList()).status).toBe(200);
    await patch(admin.cookie, target.userId, { role: 'customer' });
    expect((await operatorList()).status).toBe(403);
  });

  it('löscht beim Sperren alle Sitzungen, Entsperren erlaubt neues Anmelden', async () => {
    const admin = await person('admin');
    const target = await person();
    const second = cookieFrom(await signIn(target.email));
    expect(await sessionsOf(target.userId)).toHaveLength(2);

    const response = await patch(admin.cookie, target.userId, {
      banned: true,
      banReason: 'Missbrauch',
    });
    expect(response.body.data).toMatchObject({ banned: true, banReason: 'Missbrauch' });
    expect(await sessionsOf(target.userId)).toEqual([]);
    expect(await sessionsOf(admin.userId)).toHaveLength(1);
    expect((await me(target.cookie)).status).toBe(401);
    expect((await me(second)).status).toBe(401);
    expect((await signIn(target.email)).status).toBe(403);

    const unbanned = await patch(admin.cookie, target.userId, { banned: false });
    expect(unbanned.body.data.banned).toBe(false);
    expect(unbanned.body.data.banReason).toBeUndefined();
    expect((await userRow(target.userId)).banReason).toBeNull();
    // Alte Sitzungen bleiben weg
    expect((await me(target.cookie)).status).toBe(401);
    expect((await signIn(target.email)).status).toBe(200);
  });

  it('sperrt auch nach einer abgelaufenen Sperre wieder', async () => {
    const admin = await person('admin');
    const target = await person();
    await db
      .update(users)
      .set({ banned: true, banExpires: new Date(Date.now() - 1000) })
      .where(eq(users.id, target.userId));
    await patch(admin.cookie, target.userId, { banned: true });
    expect((await signIn(target.email)).status).toBe(403);
  });

  it('lässt das eigene Konto nicht ändern', async () => {
    const admin = await person('admin');
    await person('admin');
    for (const body of [{ role: 'customer' }, { banned: true }, { banned: false }]) {
      const response = await patch(admin.cookie, admin.userId, body);
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('OWN_ACCOUNT');
    }
    expect(await userRow(admin.userId)).toMatchObject({ role: 'admin', banned: false });
  });

  it('meldet unbekannte Benutzer', async () => {
    const admin = await person('admin');
    for (const id of ['gibt-es-nicht', '%00']) {
      const response = await patch(admin.cookie, id, { banned: true });
      expect(response.status, id).toBe(404);
      expect(response.body.error.code).toBe('USER_NOT_FOUND');
    }
  });

  it.each([
    {},
    { role: 'chef' },
    { banned: 'ja' },
    { banReason: 'ohne Sperre' },
    { banned: false, banReason: 'x' },
    { banned: true, banReason: 'x'.repeat(501) },
    { role: 'admin', email: 'neu@example.test' },
    { banExpires: null },
  ])('lehnt %j ab', async (body) => {
    const admin = await person('admin');
    const target = await person();
    const response = await patch(admin.cookie, target.userId, body);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_INPUT');
    expect(await userRow(target.userId)).toMatchObject({ role: 'customer', banned: false });
  });
});

describe('Letzter Admin', () => {
  it.each([{ banned: true }, { role: 'customer' as const }])(
    'bleibt bei gleichzeitigem %j erhalten',
    async (change) => {
      for (let round = 0; round < 5; round += 1) {
        await resetDb();
        const a = await person('admin');
        const b = await person('admin');
        // Direkt am Dienst, damit beide sicher gleichzeitig in der Transaktion sind
        const results = await Promise.allSettled([
          updateUser(a.userId, b.userId, change),
          updateUser(b.userId, a.userId, change),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect(results.find((r) => r.status === 'rejected')).toMatchObject({
          reason: { status: 409, code: 'LAST_ADMIN' },
        });
        expect(await activeAdmins()).toBe(1);
      }
    }
  );

  it('bleibt auch über HTTP erhalten', async () => {
    const a = await person('admin');
    const b = await person('admin');
    const responses = await Promise.all([
      patch(a.cookie, b.userId, { banned: true }),
      patch(b.cookie, a.userId, { banned: true }),
    ]);
    expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await activeAdmins()).toBe(1);
  });

  it('weist einen Admin ab, der inzwischen selbst keiner mehr ist', async () => {
    const a = await person('admin');
    const b = await person('admin');
    const c = await person();
    await updateUser(a.userId, b.userId, { role: 'customer' });
    await expect(updateUser(b.userId, c.userId, { banned: true })).rejects.toMatchObject({
      status: 403,
    });
    expect((await userRow(c.userId)).banned).toBe(false);
  });
});

describe('Skript user:role', () => {
  const run = (...args: string[]) =>
    promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/scripts/userRole.ts', ...args], {
      cwd: path.resolve(__dirname, '..'),
    });

  it('macht den ersten Admin', async () => {
    const target = await person('customer', 'erster@example.test');
    const { stdout } = await run('Erster@Example.test', 'admin');
    expect(stdout).toContain('erster@example.test hat jetzt die Rolle admin.');
    expect((await userRow(target.userId)).role).toBe('admin');
  });

  it('meldet unbekannte Benutzer und falsche Aufrufe', async () => {
    await expect(run('niemand@example.test', 'admin')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('Es gibt keinen Benutzer mit der E-Mail'),
    });
    for (const args of [[], ['a@example.test'], ['a@example.test', 'chef']]) {
      await expect(run(...args)).rejects.toMatchObject({
        code: 1,
        stderr: expect.stringContaining('Aufruf:'),
      });
    }
  });

  it('nimmt dem letzten Admin die Rolle nicht weg', async () => {
    await person('admin', 'einzig@example.test');
    await expect(setRoleByEmail('einzig@example.test', 'customer')).rejects.toMatchObject({
      code: 'LAST_ADMIN',
    });
  });
});

describe('Eigenes Konto', () => {
  it('ändert den Namen', async () => {
    const own = await person();
    const response = await authPost('update-user', own.cookie, { name: 'Neuer Name' });
    expect(response.status).toBe(200);
    expect((await me(own.cookie)).body.data.name).toBe('Neuer Name');
  });

  it.each([
    { role: 'admin' },
    { banned: false },
    { banReason: 'x' },
    { banExpires: new Date(0).toISOString() },
    { name: 'Trick', role: 'admin', banned: true },
  ])('ändert mit update-user %j weder Rolle noch Sperre', async (body) => {
    const own = await person();
    await authPost('update-user', own.cookie, body);
    expect(await userRow(own.userId)).toMatchObject({
      role: 'customer',
      banned: false,
      banReason: null,
      banExpires: null,
    });
  });

  it('ändert das Passwort, ohne Rolle oder Sperre anzufassen', async () => {
    const own = await person('operator');
    const newPassword = `${PASSWORD}-neu`;
    const response = await authPost('change-password', own.cookie, {
      currentPassword: PASSWORD,
      newPassword,
      role: 'admin',
      banned: true,
    });
    expect(response.status).toBe(200);
    expect(await userRow(own.userId)).toMatchObject({ role: 'operator', banned: false });
    expect((await signIn(own.email)).status).toBe(401);
    expect((await signIn(own.email, newPassword)).status).toBe(200);
  });

  it('lässt Gäste und gesperrte Konten weder Name noch Passwort ändern', async () => {
    const admin = await person('admin');
    const own = await person();
    await patch(admin.cookie, own.userId, { banned: true });
    for (const cookie of ['', own.cookie]) {
      expect((await authPost('update-user', cookie, { name: 'Weg' })).status).toBe(401);
      const password = await authPost('change-password', cookie, {
        currentPassword: PASSWORD,
        newPassword: `${PASSWORD}-neu`,
      });
      expect(password.status).toBe(401);
    }
    expect((await userRow(own.userId)).name).toBe('Test Person');
  });
});

describe('Übrig gebliebene Sitzung eines gesperrten Kontos', () => {
  // banned direkt in der DB: die Sitzung bleibt bestehen
  async function lockedWithSession() {
    const own = await person();
    await db.update(users).set({ banned: true }).where(eq(users.id, own.userId));
    expect(await sessionsOf(own.userId)).toHaveLength(1);
    return own;
  }

  const locked = { code: 'ACCOUNT_LOCKED', message: 'Dieses Konto ist gesperrt.' };

  it('darf weder Name noch Passwort ändern', async () => {
    const own = await lockedWithSession();
    const name = await authPost('update-user', own.cookie, { name: 'Weg' });
    const password = await authPost('change-password', own.cookie, {
      currentPassword: PASSWORD,
      newPassword: `${PASSWORD}-neu`,
    });
    for (const response of [name, password]) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual(locked);
    }
    expect((await userRow(own.userId)).name).toBe('Test Person');
    await db.update(users).set({ banned: false }).where(eq(users.id, own.userId));
    expect((await signIn(own.email)).status).toBe(200);
  });

  it('darf auch die übrigen Sitzungs-Routen nicht nutzen', async () => {
    const own = await lockedWithSession();
    for (const route of ['get-session', 'list-sessions']) {
      const response = await request(app).get(`/api/v1/auth/${route}`).set('Cookie', own.cookie);
      expect(response.status, route).toBe(403);
      expect(response.body).toEqual(locked);
    }
    expect((await authPost('revoke-other-sessions', own.cookie, {})).status).toBe(403);
  });

  it('kann sich noch abmelden', async () => {
    const own = await lockedWithSession();
    expect((await authPost('sign-out', own.cookie, {})).status).toBe(200);
    expect(await sessionsOf(own.userId)).toEqual([]);
  });
});
