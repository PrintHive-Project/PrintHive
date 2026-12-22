import path from 'path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

// Gilt aus src/db und aus dist/db
const migrationsFolder = path.resolve(__dirname, '../../drizzle');

export async function runMigrations(databaseUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    await migrate(drizzle(pool), { migrationsFolder });
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  const { config } = await import('../config.js');
  await runMigrations(config.databaseUrl);
  console.log('Migrationen eingespielt.');
}

// Nur beim direkten Aufruf (npm run db:migrate), nicht beim Import
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  main().catch((error: unknown) => {
    console.error('Migration fehlgeschlagen:', error);
    process.exitCode = 1;
  });
}
