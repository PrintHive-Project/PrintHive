import { runMigrations } from '../src/db/migrate';

export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL ist nicht gesetzt.');
  }
  // Die Tests leeren Tabellen, deshalb nur eine Test-Datenbank zulassen
  if (!new URL(url).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL muss auf eine Datenbank mit Endung _test zeigen.');
  }
  await runMigrations(url);
}
