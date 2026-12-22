import type { Server } from 'node:http';
import path from 'node:path';
import { createApp } from './app';
import { config } from './config';
import { pool } from './db/client';
import { createStorage } from './services/storage';
import { removeStaleTempFiles } from './services/tempFiles';

let server: Server | undefined;

async function start(): Promise<void> {
  const storage = createStorage(config);
  await storage.init();
  await removeStaleTempFiles(path.join(config.uploadDir, 'tmp'));
  server = createApp({ storage }).listen(config.port, () => {
    console.log(`PrintHive Backend API läuft auf Port ${config.port} (${config.env})`);
    console.log(`Health-Check: ${config.apiUrl}/api/v1/health`);
  });
}

start().catch((error: unknown) => {
  console.error('Start fehlgeschlagen:', error);
  process.exit(1);
});

let stopping = false;

function shutdown(signal: string): void {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} empfangen, Server wird beendet.`);
  // Haengende Verbindungen duerfen das Beenden nicht blockieren
  setTimeout(() => process.exit(1), 10_000).unref();
  // Signal waehrend des Starts: es gibt noch nichts zu schliessen
  if (!server) process.exit(0);
  server.close(() => {
    pool
      .end()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        console.error('Fehler beim Schliessen des Datenbank-Pools:', error);
        process.exit(1);
      });
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
