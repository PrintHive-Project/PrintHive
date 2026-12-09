import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { config } from '../config';
import * as schema from './schema';

if (!config.databaseUrl) {
  throw new Error(
    'DATABASE_URL ist nicht gesetzt. Bitte DATABASE_URL in der .env-Datei konfigurieren.'
  );
}

// Pool wird beim Import nur erzeugt, eine Verbindung entsteht erst bei der ersten Abfrage.
export const pool = new Pool({ connectionString: config.databaseUrl });

export const db = drizzle(pool, { schema });
