import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { runMigrations } from '../../src/db/migrate';

// Eigene Wegwerf-Datenbank neben der Test-Datenbank
const name = `${new URL(config.databaseUrl).pathname.slice(1)}_migration`;
const url = Object.assign(new URL(config.databaseUrl), { pathname: `/${name}` }).href;
const admin = new Client({ connectionString: config.databaseUrl });
let folder: string;

beforeAll(async () => {
  await admin.connect();
  folder = await mkdtemp(path.join(os.tmpdir(), 'printhive-migration-'));
});

afterAll(async () => {
  await admin.query(`drop database if exists "${name}"`);
  await admin.end();
  await rm(folder, { recursive: true, force: true });
});

async function emptyDatabase(): Promise<void> {
  await admin.query(`drop database if exists "${name}"`);
  await admin.query(`create database "${name}"`);
}

// Nur die ersten beiden Migrationen (Stand 0001)
async function migrateTo0001(pool: Pool): Promise<void> {
  await cp(path.resolve(__dirname, '../../drizzle'), folder, { recursive: true });
  const journalPath = path.join(folder, 'meta/_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: unknown[] };
  await writeFile(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, 2) }));
  await migrate(drizzle(pool), { migrationsFolder: folder });
}

describe('Migrationen', () => {
  it('laufen auf leerer Datenbank und ein zweites Mal', async () => {
    await emptyDatabase();
    await runMigrations(url);
    await expect(runMigrations(url)).resolves.toBeUndefined();
  });

  it('behalten Daten aus dem Stand 0001', async () => {
    await emptyDatabase();
    const pool = new Pool({ connectionString: url });
    try {
      await migrateTo0001(pool);
      await pool.query(`insert into users (id, name, email) values ('u', 'N', 'n@example.test')`);
      const { rows } = await pool.query<{ id: string }>(
        `insert into orders (user_id, file_name, file_size_bytes, file_key)
         values ('u', 'a.stl', 1, 'a.stl') returning id`
      );
      await pool.query(`insert into mesh_results (order_id, check_status) values ($1, 'PASSED')`, [
        rows[0].id,
      ]);
      await runMigrations(url);
      const after = await pool.query('select check_status, defect_edges from mesh_results');
      expect(after.rows).toEqual([{ check_status: 'PASSED', defect_edges: [] }]);
    } finally {
      await pool.end();
    }
  });
});
