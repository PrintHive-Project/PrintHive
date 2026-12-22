import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { db, pool } from '../src/db/client';
import { meshResults } from '../src/db/schema';
import { ORIGIN, makeRole, resetDb, signUp } from './helpers';

// Ganzer Ablauf mit echter Pruefung, nichts wird direkt in der DB gesetzt
const app = createApp();
const assets = path.resolve(__dirname, '../../../packages/test-assets');

beforeEach(resetDb);

afterAll(async () => {
  await rm(config.uploadDir, { recursive: true, force: true });
  await pool.end();
});

async function people() {
  const customer = await signUp(app);
  const operator = await signUp(app);
  await makeRole(operator.userId, 'operator');
  return { customer: customer.cookie, operator: operator.cookie };
}

async function upload(cookie: string, name: string) {
  return request(app)
    .post('/api/v1/orders/upload')
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .attach('file', await readFile(path.join(assets, name)), name);
}

function submit(cookie: string, id: string) {
  return request(app)
    .post(`/api/v1/orders/${id}/submit`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .send({ material: 'PLA', quantity: 1 });
}

function setStatus(cookie: string, id: string, status: string) {
  return request(app)
    .patch(`/api/v1/orders/${id}/status`)
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .send({ status });
}

describe('Vom Upload bis ins Archiv', () => {
  it.each(['sample_cube.stl', 'sample_cube.obj'])('führt %s durch alle Schritte', async (name) => {
    const { customer, operator } = await people();
    const created = await upload(customer, name);
    expect(created.status).toBe(201);
    expect(created.body.data.analysis).toMatchObject({ checkStatus: 'PASSED', volumeCm3: 8 });
    const id: string = created.body.data.id;

    expect((await submit(customer, id)).body.data.status).toBe('SUBMITTED');
    for (const status of ['PRINTING', 'DONE', 'ARCHIVED']) {
      const response = await setStatus(operator, id, status);
      expect(response.status, status).toBe(200);
      expect(response.body.data.status).toBe(status);
    }

    const detail = await request(app).get(`/api/v1/orders/${id}`).set('Cookie', customer);
    expect(detail.body.data.history.map((entry: { status: string }) => entry.status)).toEqual([
      'DRAFT',
      'SUBMITTED',
      'PRINTING',
      'DONE',
      'ARCHIVED',
    ]);
  });

  it('lässt ein undichtes Modell nicht absenden', async () => {
    const { customer } = await people();
    const created = await upload(customer, 'cube_open.stl');
    expect(created.body.data.analysis.checkStatus).toBe('FAILED');
    const response = await submit(customer, created.body.data.id);
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('MODEL_NOT_PRINTABLE');
  });
});

describe('Betreiber-Liste', () => {
  it('lässt die defekten Kanten leer, das Detail liefert sie', async () => {
    const { customer, operator } = await people();
    const id: string = (await upload(customer, 'sample_cube.stl')).body.data.id;
    await submit(customer, id);
    // Ein undichtes Modell kommt nicht durch die App in die Liste
    await db
      .update(meshResults)
      .set({ defectEdges: [[0, 0, 0, 1, 0, 0]] })
      .where(eq(meshResults.orderId, id));

    const list = await request(app).get('/api/v1/operator/orders').set('Cookie', operator);
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.items[0].analysis.defectEdges).toEqual([]);
    const detail = await request(app).get(`/api/v1/orders/${id}`).set('Cookie', operator);
    expect(detail.body.data.analysis.defectEdges).toEqual([[0, 0, 0, 1, 0, 0]]);
  });
});
