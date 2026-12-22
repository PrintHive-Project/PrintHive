import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { config } from '../config';
import * as schema from './schema';

// Pool wird beim Import nur erzeugt, eine Verbindung entsteht erst bei der ersten Abfrage.
// Die Zeitlimits gelten nicht fuer Migrationen, die haben einen eigenen Pool.
export const pool = new Pool({
  connectionString: config.databaseUrl,
  connectionTimeoutMillis: 5000,
  statement_timeout: 15_000,
  // Falls gar keine Antwort mehr kommt (Netz weg)
  query_timeout: 20_000,
  idle_in_transaction_session_timeout: 30_000,
});

// Ohne Listener wuerde ein Fehler einer ruhenden Verbindung den Prozess beenden
pool.on('error', (error) => {
  console.error('Datenbankverbindung verloren:', error.message);
});

// Bei ausgeliehenen Verbindungen (Transaktion) hoert der Pool nicht zu, auch das beendet sonst
// den Prozess. Die Abfrage selbst scheitert trotzdem.
pool.on('connect', (client) => {
  client.on('error', (error) => {
    console.error('Datenbankverbindung getrennt:', error.message);
  });
});

export const db = drizzle(pool, { schema });
