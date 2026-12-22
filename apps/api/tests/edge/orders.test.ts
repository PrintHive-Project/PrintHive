import { mkdir, rm } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORDER_STATUS_TRANSITIONS, type OrderStatus } from '@printhive/shared-types';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import { db, pool } from '../../src/db/client';
import { meshResults, orderStatusHistory, orders } from '../../src/db/schema';
import { ORIGIN, makeRole, resetDb, signUp } from '../helpers';

const app = createApp();
const STATUSES = Object.keys(ORDER_STATUS_TRANSITIONS) as OrderStatus[];

type Person = Awaited<ReturnType<typeof signUp>>;
let customer: Person;
let operator: Person;
let second: Person;
let admin: Person;

beforeAll(async () => {
  await resetDb();
  await mkdir(config.uploadDir, { recursive: true });
  [customer, operator, second, admin] = await Promise.all([
    signUp(app),
    signUp(app),
    signUp(app),
    signUp(app),
  ]);
  await makeRole(operator.userId, 'operator');
  await makeRole(second.userId, 'operator');
  await makeRole(admin.userId, 'admin');
});

afterAll(async () => {
  await rm(config.uploadDir, { recursive: true, force: true });
  await pool.end();
});

async function createOrder(
  values: Partial<typeof orders.$inferInsert> = {},
  check: 'PASSED' | 'FAILED' | 'PENDING' = 'PASSED'
): Promise<string> {
  const status = values.status ?? 'DRAFT';
  const [order] = await db
    .insert(orders)
    .values({
      userId: customer.userId,
      fileName: 'a.stl',
      fileSizeBytes: 1,
      fileKey: 'a.stl',
      material: status === 'DRAFT' ? null : 'PLA',
      ...values,
    })
    .returning();
  await db.insert(meshResults).values({ orderId: order.id, checkStatus: check });
  return order.id;
}

function send(person: Person, method: 'post' | 'patch', url: string, body: object) {
  return request(app)
    [method](`/api/v1${url}`)
    .set('Origin', ORIGIN)
    .set('Cookie', person.cookie)
    .send(body);
}

const get = (person: Person, url: string) =>
  request(app).get(`/api/v1${url}`).set('Cookie', person.cookie);

const submit = (id: string, body: object) => send(customer, 'post', `/orders/${id}/submit`, body);
const historyOf = (id: string) =>
  db.select().from(orderStatusHistory).where(eq(orderStatusHistory.orderId, id));

describe('Eingaben beim Absenden', () => {
  it.each([
    ['Menge 0', { quantity: 0 }],
    ['Menge 101', { quantity: 101 }],
    ['Menge 1.5', { quantity: 1.5 }],
    ['Menge als Text', { quantity: '5' }],
    ['Menge null', { quantity: null }],
    ['Farbe 51 Zeichen', { color: 'a'.repeat(51) }],
    ['Notiz 1001 Zeichen', { note: 'a'.repeat(1001) }],
    ['Notiz mit NUL', { note: 'a\u0000b' }],
    ['unbekanntes Feld', { status: 'DONE' }],
    ['fremde userId', { userId: 'x' }],
  ])('lehnt ab: %s', async (_name, change) => {
    const id = await createOrder();
    const response = await submit(id, { material: 'PLA', quantity: 1, ...change });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_INPUT');
    expect(await historyOf(id)).toHaveLength(0);
  });

  it('nimmt die Grenzwerte an, auch mit Emoji und Rand-Leerzeichen', async () => {
    const note = '😀'.repeat(500);
    const response = await submit(await createOrder(), {
      material: 'PETG',
      quantity: 100,
      color: `  ${'ü'.repeat(50)}  `,
      note,
    });
    expect(response.status).toBe(200);
    expect(response.body.data.settings).toEqual({
      material: 'PETG',
      quantity: 100,
      color: 'ü'.repeat(50),
      note,
    });
  });

  it('versteht die Nummer in Großschreibung, aber keine anderen Formate', async () => {
    const id = await createOrder();
    for (const wrong of [id.replaceAll('-', ''), `{${id}}`, `${id}0`, '1', '%00']) {
      const response = await get(customer, `/orders/${wrong}`);
      expect(response.status, wrong).toBe(404);
    }
    expect((await get(customer, `/orders/${id.toUpperCase()}`)).body.data.id).toBe(id);
    const response = await submit(id.toUpperCase(), { material: 'PLA', quantity: 1 });
    expect(response.status).toBe(200);
  });
});

describe('Statuswechsel', () => {
  it.each([
    ['admin', 200],
    ['customer', 403],
  ] as const)('ganze Matrix für %s', async (role, allowed) => {
    const actor = role === 'admin' ? admin : customer;
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        const userId = role === 'admin' ? admin.userId : customer.userId;
        const id = await createOrder({ status: from, userId });
        const reason = to === 'REJECTED' ? 'Zu dünn' : undefined;
        const response = await send(actor, 'patch', `/orders/${id}/status`, { status: to, reason });
        const ok = ORDER_STATUS_TRANSITIONS[from].includes(to);
        expect(response.status, `${from} -> ${to}`).toBe(role === 'customer' ? 403 : ok ? allowed : 409);
      }
    }
  });

  it('lässt von zwei Betreibern genau einen gewinnen, mit genau einem Eintrag', async () => {
    for (let round = 0; round < 3; round += 1) {
      const id = await createOrder({ status: 'PRINTING' });
      const responses = await Promise.all(
        [operator, second].map((person) =>
          send(person, 'patch', `/orders/${id}/status`, { status: 'DONE' })
        )
      );
      expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
      expect(await historyOf(id)).toHaveLength(1);
    }
  });

  it.each(['', '   ', '\n\t'])('lehnt nicht ohne Grund ab (%j)', async (reason) => {
    const id = await createOrder({ status: 'SUBMITTED' });
    const response = await send(operator, 'patch', `/orders/${id}/status`, {
      status: 'REJECTED',
      reason,
    });
    expect(response.status).toBe(400);
    expect(await historyOf(id)).toHaveLength(0);
  });
});

describe('Blättern', () => {
  it.each(['0', '-1', 'abc', '1.5', '', '1000000'])('lehnt Seite %j ab', async (page) => {
    expect((await get(operator, `/operator/orders?page=${page}`)).status).toBe(400);
    expect((await get(admin, `/admin/users?page=${page}`)).status).toBe(400);
  });

  it('teilt 0, 1, 50 und 51 Einträge richtig auf, ohne Entwürfe', async () => {
    await db.delete(orders);
    const list = async (page: number) =>
      (await get(operator, `/operator/orders?page=${page}`)).body.data;
    await createOrder();
    expect(await list(1)).toMatchObject({ items: [], total: 0 });
    await createOrder({ status: 'SUBMITTED', createdAt: new Date('2026-01-01') });
    expect(await list(1)).toMatchObject({ total: 1 });
    await Promise.all(Array.from({ length: 49 }, () => createOrder({ status: 'SUBMITTED' })));
    const first = await list(1);
    expect(first.items).toHaveLength(50);
    expect((await list(2)).items).toEqual([]);
    // Neuer Auftrag waehrend des Blaetterns: landet hinten, nichts doppelt
    const added = await createOrder({ status: 'SUBMITTED' });
    expect((await list(2)).items.map((item: { id: string }) => item.id)).toEqual([added]);
    expect((await list(1)).items).toEqual(first.items);
    expect((await list(999999)).items).toEqual([]);
  });
});
