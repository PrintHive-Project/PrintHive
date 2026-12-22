// Datenbank kurz weg: eigene Verbindungen beenden, der Server bleibt laufen
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import { pool } from '../../src/db/client';
import { resetDb, signUp } from '../helpers';

const app = createApp();
const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(resetDb);
afterAll(async () => {
  log.mockRestore();
  await pool.end();
});

// Trennt alle anderen Verbindungen zur eigenen Test-Datenbank
async function killConnections(): Promise<void> {
  const client = new Client({ connectionString: config.databaseUrl });
  await client.connect();
  await client.query(
    `select pg_terminate_backend(pid) from pg_stat_activity
     where datname = current_database() and pid <> pg_backend_pid()`
  );
  await client.end();
}

describe('Datenbank kurz weg', () => {
  it('erholt sich nach getrennten Verbindungen', async () => {
    const { cookie } = await signUp(app);
    await killConnections();
    await vi.waitFor(async () =>
      expect((await request(app).get('/api/v1/me').set('Cookie', cookie)).status).toBe(200)
    );
  });

  it('übersteht eine Trennung mitten in einer Transaktion', async () => {
    const client = await pool.connect();
    await client.query('begin');
    const lost = new Promise<void>((resolve) => client.once('end', () => resolve()));
    await killConnections();
    await lost;
    await expect(client.query('select 1')).rejects.toThrow();
    client.release();
    expect((await pool.query('select 1 as ok')).rows).toEqual([{ ok: 1 }]);
  });

  it('meldet 503 statt 500, wenn die Sitzung nicht geprüft werden kann', async () => {
    const { cookie } = await signUp(app);
    const query = vi.spyOn(pool, 'query').mockImplementation(() => {
      throw new Error('connect ECONNREFUSED');
    });
    const response = await request(app).get('/api/v1/me').set('Cookie', cookie);
    query.mockRestore();
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DATABASE_UNAVAILABLE');
  });

  it('bricht hängende Abfragen nach einer festen Zeit ab', async () => {
    const { rows } = await pool.query('show statement_timeout');
    expect(rows).toEqual([{ statement_timeout: '15s' }]);
    expect(pool.options).toMatchObject({ connectionTimeoutMillis: 5000, query_timeout: 20000 });
  });
});
