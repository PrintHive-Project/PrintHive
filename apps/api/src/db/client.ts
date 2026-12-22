import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { config } from '../config';
import * as schema from './schema';

// Pool wird beim Import nur erzeugt, eine Verbindung entsteht erst bei der ersten Abfrage.
export const pool = new Pool({
  connectionString: config.databaseUrl,
  connectionTimeoutMillis: 5000,
});

// Ohne Listener wuerde ein Fehler einer ruhenden Verbindung den Prozess beenden
pool.on('error', (error) => {
  console.error('Datenbankverbindung verloren:', error.message);
});

export const db = drizzle(pool, { schema });
