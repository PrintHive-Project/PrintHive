import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ORDER_STATUS_TRANSITIONS,
  type CheckStatus,
  type OrderStatus,
  type UserRole,
} from '@printhive/shared-types';
import { createApp } from '../src/app';
import { db, pool } from '../src/db/client';
import { meshResults, orderStatusHistory, orders } from '../src/db/schema';
import { ORIGIN, makeRole, resetDb, signUp } from './helpers';

const app = createApp();

type Person = Awaited<ReturnType<typeof signUp>>;
type Who = 'guest' | 'owner' | 'stranger' | 'operator' | 'admin';
const PEOPLE: Who[] = ['guest', 'owner', 'stranger', 'operator', 'admin'];
const STATUSES = Object.keys(ORDER_STATUS_TRANSITIONS) as OrderStatus[];

let people: Record<Exclude<Who, 'guest'>, Person>;

async function person(role: UserRole): Promise<Person> {
  const created = await signUp(app);
  if (role !== 'customer') await makeRole(created.userId, role);
  return created;
}

beforeAll(async () => {
  await resetDb();
  people = {
    owner: await person('customer'),
    stranger: await person('customer'),
    operator: await person('operator'),
    admin: await person('admin'),
  };
});

beforeEach(async () => {
  await db.delete(orders);
});

afterAll(async () => {
  await pool.end();
});

interface OrderSetup {
  status?: OrderStatus;
  check?: CheckStatus;
  userId?: string;
  createdAt?: Date;
}

// Direkt in der DB: die Pruefung selbst wird hier nicht getestet
async function createOrder(setup: OrderSetup = {}): Promise<string> {
  const status = setup.status ?? 'DRAFT';
  const [order] = await db
    .insert(orders)
    .values({
      userId: setup.userId ?? people.owner.userId,
      fileName: 'teil.stl',
      fileSizeBytes: 100,
      fileKey: `${randomUUID()}.stl`,
      status,
      material: status === 'DRAFT' ? null : 'PLA',
      createdAt: setup.createdAt,
    })
    .returning();
  await db.insert(meshResults).values({ orderId: order.id, checkStatus: setup.check ?? 'PASSED' });
  await db.insert(orderStatusHistory).values({ orderId: order.id, status, changedBy: order.userId });
  return order.id;
}

function call(who: Who, method: 'get' | 'post' | 'patch', path: string, body?: object) {
  const req = request(app)[method](`/api/v1${path}`).set('Origin', ORIGIN);
  if (who !== 'guest') req.set('Cookie', people[who].cookie);
  return body ? req.send(body) : req;
}

const submit = (who: Who, id: string, body: object = { material: 'PLA', quantity: 1 }) =>
  call(who, 'post', `/orders/${id}/submit`, body);
const setStatus = (who: Who, id: string, body: object) =>
  call(who, 'patch', `/orders/${id}/status`, body);

async function row(id: string) {
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  return order;
}

async function historyOf(id: string) {
  return db
    .select()
    .from(orderStatusHistory)
    .where(eq(orderStatusHistory.orderId, id))
    .orderBy(asc(orderStatusHistory.createdAt));
}

describe('Berechtigungen je Route', () => {
  it('Absenden: nur der Eigentümer', async () => {
    const expected: Record<Who, number> = {
      guest: 401,
      owner: 200,
      stranger: 404,
      operator: 404,
      admin: 404,
    };
    for (const who of PEOPLE) {
      const id = await createOrder();
      const response = await submit(who, id);
      expect(response.status, who).toBe(expected[who]);
      expect((await row(id)).status, who).toBe(who === 'owner' ? 'SUBMITTED' : 'DRAFT');
    }
  });

  it('Absenden: auch Betreiber und Admin beim eigenen Entwurf', async () => {
    for (const who of ['operator', 'admin'] as const) {
      const id = await createOrder({ userId: people[who].userId });
      expect((await submit(who, id)).status, who).toBe(200);
    }
  });

  it('Statuswechsel: nur Betreiber und Admin', async () => {
    const expected: Record<Who, number> = {
      guest: 401,
      owner: 403,
      stranger: 403,
      operator: 200,
      admin: 200,
    };
    for (const who of PEOPLE) {
      const id = await createOrder({ status: 'SUBMITTED' });
      const response = await setStatus(who, id, { status: 'PRINTING' });
      expect(response.status, who).toBe(expected[who]);
      expect((await row(id)).status, who).toBe(expected[who] === 200 ? 'PRINTING' : 'SUBMITTED');
      expect(await historyOf(id), who).toHaveLength(expected[who] === 200 ? 2 : 1);
    }
  });

  it('Detail: fremde Entwürfe sieht niemand, andere Aufträge auch Betreiber und Admin', async () => {
    const draft = await createOrder();
    const sent = await createOrder({ status: 'SUBMITTED' });
    const expected: Record<Who, [number, number]> = {
      guest: [401, 401],
      owner: [200, 200],
      stranger: [404, 404],
      operator: [404, 200],
      admin: [404, 200],
    };
    for (const who of PEOPLE) {
      const statuses = [
        (await call(who, 'get', `/orders/${draft}`)).status,
        (await call(who, 'get', `/orders/${sent}`)).status,
      ];
      expect(statuses, who).toEqual(expected[who]);
    }
  });

  it('eigene Liste zeigt auch Betreiber und Admin nur eigene Aufträge', async () => {
    await createOrder({ status: 'SUBMITTED' });
    for (const who of ['stranger', 'operator', 'admin'] as const) {
      expect((await call(who, 'get', '/orders')).body.data, who).toEqual([]);
    }
  });

  it('Betreiber-Liste: nur Betreiber und Admin', async () => {
    const expected: Record<Who, number> = {
      guest: 401,
      owner: 403,
      stranger: 403,
      operator: 200,
      admin: 200,
    };
    for (const who of PEOPLE) {
      const response = await call(who, 'get', '/operator/orders');
      expect(response.status, who).toBe(expected[who]);
    }
  });

  it('prüft die Berechtigung vor der Eingabe', async () => {
    const id = await createOrder({ status: 'SUBMITTED' });
    expect((await setStatus('owner', id, { quatsch: true })).status).toBe(403);
    expect((await submit('guest', id, {})).status).toBe(401);
  });

  it('lehnt Absenden und Statuswechsel von fremder Herkunft ab', async () => {
    const id = await createOrder({ status: 'SUBMITTED' });
    const response = await request(app)
      .patch(`/api/v1/orders/${id}/status`)
      .set('Origin', 'https://boese.example.test')
      .set('Cookie', people.operator.cookie)
      .send({ status: 'PRINTING' });
    expect(response.status).toBe(403);
    expect((await row(id)).status).toBe('SUBMITTED');
  });
});

describe('Absenden (/F50/)', () => {
  it('speichert die Einstellungen und den Statusverlauf', async () => {
    const id = await createOrder();
    const response = await submit('owner', id, {
      material: 'PETG',
      quantity: 3,
      color: ' rot ',
      note: 'bitte bald',
    });
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id,
      status: 'SUBMITTED',
      settings: { material: 'PETG', quantity: 3, color: 'rot', note: 'bitte bald' },
    });
    expect(await historyOf(id)).toMatchObject([
      { status: 'DRAFT' },
      { status: 'SUBMITTED', changedBy: people.owner.userId },
    ]);
  });

  it('lässt leere Farbe und Notiz weg', async () => {
    const id = await createOrder();
    const response = await submit('owner', id, {
      material: 'PLA',
      quantity: 100,
      color: '',
      note: '  ',
    });
    expect(response.status).toBe(200);
    expect(response.body.data.settings).toEqual({ material: 'PLA', quantity: 100 });
  });

  it.each([
    [{}, ['material', 'quantity']],
    [{ material: 'ABS', quantity: 1 }, ['material']],
    [{ material: 'PLA', quantity: 0 }, ['quantity']],
    [{ material: 'PLA', quantity: 101 }, ['quantity']],
    [{ material: 'PLA', quantity: 1.5 }, ['quantity']],
    [{ material: 'PLA', quantity: '2' }, ['quantity']],
    [{ material: 'PLA', quantity: 1, color: 'x'.repeat(51) }, ['color']],
    [{ material: 'PLA', quantity: 1, note: 'x'.repeat(1001) }, ['note']],
    [{ material: 'PLA', quantity: 1, note: 'a\u0000b' }, ['note']],
    [{ material: 'PLA', quantity: 1, status: 'DONE', userId: 'x' }, ['status', 'userId']],
  ])('lehnt %j mit INVALID_INPUT ab', async (body, fields) => {
    const id = await createOrder();
    const response = await submit('owner', id, body);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_INPUT');
    expect(Object.keys(response.body.error.details).sort()).toEqual(fields.sort());
    expect((await row(id)).status).toBe('DRAFT');
  });

  it.each(['PENDING', 'FAILED'] as const)('lehnt ein Modell mit Prüfstatus %s ab', async (check) => {
    const id = await createOrder({ check });
    const response = await submit('owner', id);
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('MODEL_NOT_PRINTABLE');
    expect((await row(id)).status).toBe('DRAFT');
  });

  it('geht nur beim Entwurf', async () => {
    for (const status of STATUSES.filter((value) => value !== 'DRAFT')) {
      const id = await createOrder({ status });
      const response = await submit('owner', id);
      expect(response.status, status).toBe(409);
      expect(response.body.error.code).toBe('INVALID_STATUS');
    }
  });

  it('kennt unbekannte Aufträge nicht', async () => {
    for (const id of [randomUUID(), 'keine-uuid']) {
      expect((await submit('owner', id)).body.error.code).toBe('ORDER_NOT_FOUND');
    }
  });

  it('sendet bei gleichzeitigen Anfragen nur einmal ab', async () => {
    const id = await createOrder();
    const responses = await Promise.all([1, 2, 3, 4].map(() => submit('owner', id)));
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    expect(await historyOf(id)).toHaveLength(2);
  });
});

describe('Statuswechsel (/F70/, /F80/)', () => {
  it('erlaubt genau die Übergänge aus der Tabelle', async () => {
    let allowed = 0;
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        // Eigener Auftrag, damit auch der Entwurf sichtbar ist
        const id = await createOrder({ status: from, userId: people.operator.userId });
        const reason = to === 'REJECTED' ? 'Zu dünn' : undefined;
        const response = await setStatus('operator', id, { status: to, reason });
        const ok = ORDER_STATUS_TRANSITIONS[from].includes(to);
        expect(response.status, `${from} -> ${to}`).toBe(ok ? 200 : 409);
        if (ok) allowed += 1;
        else expect(response.body.error.code).toBe('INVALID_STATUS_TRANSITION');
        expect((await row(id)).status).toBe(ok ? to : from);
      }
    }
    expect(allowed).toBe(5);
  });

  it('entspricht dem Aktivitätsdiagramm', () => {
    expect(ORDER_STATUS_TRANSITIONS).toEqual({
      DRAFT: [],
      SUBMITTED: ['PRINTING', 'REJECTED'],
      PRINTING: ['DONE'],
      DONE: ['ARCHIVED'],
      REJECTED: ['ARCHIVED'],
      ARCHIVED: [],
    });
  });

  it('versteckt fremde Entwürfe vor Betreiber und Admin', async () => {
    const id = await createOrder();
    for (const who of ['operator', 'admin'] as const) {
      const response = await setStatus(who, id, { status: 'PRINTING' });
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('ORDER_NOT_FOUND');
    }
  });

  it('behält den Ablehnungsgrund beim Archivieren', async () => {
    const id = await createOrder({ status: 'SUBMITTED' });
    const rejected = await setStatus('operator', id, {
      status: 'REJECTED',
      reason: ' Wände zu dünn ',
    });
    expect(rejected.body.data.rejectReason).toBe('Wände zu dünn');
    const archived = await setStatus('admin', id, { status: 'ARCHIVED' });
    expect(archived.status).toBe(200);
    expect(archived.body.data.rejectReason).toBe('Wände zu dünn');

    const detail = await call('owner', 'get', `/orders/${id}`);
    expect(detail.body.data.history).toEqual([
      { status: 'SUBMITTED', createdAt: expect.any(String) },
      { status: 'REJECTED', note: 'Wände zu dünn', createdAt: expect.any(String) },
      { status: 'ARCHIVED', createdAt: expect.any(String) },
    ]);
    // Der Bearbeiter bleibt ungenannt
    expect(JSON.stringify(detail.body)).not.toContain(people.operator.userId);
    expect(JSON.stringify(detail.body)).not.toContain(people.admin.userId);
  });

  it.each([
    [{ status: 'REJECTED' }, ['reason']],
    [{ status: 'REJECTED', reason: '   ' }, ['reason']],
    [{ status: 'REJECTED', reason: 'x'.repeat(1001) }, ['reason']],
    [{ status: 'PRINTING', reason: 'egal' }, ['reason']],
    [{ status: 'WEG' }, ['status']],
    [{ status: 'PRINTING', rejectReason: 'x' }, ['rejectReason']],
  ])('lehnt %j mit INVALID_INPUT ab', async (body, fields) => {
    const id = await createOrder({ status: 'SUBMITTED' });
    const response = await setStatus('operator', id, body);
    expect(response.status).toBe(400);
    expect(Object.keys(response.body.error.details)).toEqual(fields);
    expect((await row(id)).status).toBe('SUBMITTED');
  });

  it('lässt bei gleichzeitiger Änderung nur eine durch', async () => {
    for (let round = 0; round < 5; round += 1) {
      const id = await createOrder({ status: 'SUBMITTED' });
      const responses = await Promise.all([
        setStatus('operator', id, { status: 'PRINTING' }),
        setStatus('admin', id, { status: 'REJECTED', reason: 'Nein' }),
      ]);
      expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
      const winner = responses.find((r) => r.status === 200);
      expect((await row(id)).status).toBe(winner?.body.data.status);
      expect(await historyOf(id)).toHaveLength(2);
    }
  });
});

describe('Betreiber-Liste', () => {
  const list = async (query = '') => (await call('operator', 'get', `/operator/orders${query}`)).body;

  it('zeigt ohne Filter alles außer Entwurf und Archiv, älteste zuerst, mit Kunde', async () => {
    const ids = new Map<OrderStatus, string>();
    for (const [index, status] of STATUSES.entries()) {
      // Spaeter angelegt heisst hier aelter
      const createdAt = new Date(Date.UTC(2026, 0, 20 - index));
      ids.set(status, await createOrder({ status, createdAt }));
    }
    const all = await list();
    expect(all.data).toMatchObject({ page: 1, pageSize: 50, total: 4 });
    expect(all.data.items.map((item: { id: string }) => item.id)).toEqual(
      (['REJECTED', 'DONE', 'PRINTING', 'SUBMITTED'] as const).map((status) => ids.get(status))
    );
    expect(all.data.items[0].customer).toEqual({
      id: people.owner.userId,
      name: 'Test Person',
      email: people.owner.email,
    });
    expect(JSON.stringify(all)).not.toContain('fileKey');

    const archived = await list('?status=ARCHIVED');
    expect(archived.data.total).toBe(1);
    expect(archived.data.items[0].id).toBe(ids.get('ARCHIVED'));
  });

  it('blättert in Seiten zu 50', async () => {
    await db.insert(orders).values(
      Array.from({ length: 51 }, (_, index) => ({
        userId: people.owner.userId,
        fileName: `${index}.stl`,
        fileSizeBytes: 1,
        fileKey: randomUUID(),
        status: 'SUBMITTED' as const,
        material: 'PLA' as const,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
      }))
    );
    const first = await list('?status=SUBMITTED&page=1');
    const second = await list('?status=SUBMITTED&page=2');
    expect(first.data.items).toHaveLength(50);
    expect(first.data.total).toBe(51);
    expect(second.data.items.map((item: { fileName: string }) => item.fileName)).toEqual(['50.stl']);
    expect((await list('?page=3')).data.items).toEqual([]);
  });

  it.each(['?status=DRAFT', '?status=x', '?page=0', '?page=abc', '?page=1&page=2', '?alle=1'])(
    'lehnt %s ab',
    async (query) => {
      expect((await list(query)).error.code).toBe('INVALID_INPUT');
    }
  );
});
