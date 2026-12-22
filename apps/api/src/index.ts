import { createApp } from './app';
import { config } from './config';
import { pool } from './db/client';

const server = createApp().listen(config.port, () => {
  console.log(`PrintHive Backend API läuft auf Port ${config.port} (${config.env})`);
  console.log(`Health-Check: ${config.apiUrl}/api/v1/health`);
});

let stopping = false;

function shutdown(signal: string): void {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} empfangen, Server wird beendet.`);
  // Haengende Verbindungen duerfen das Beenden nicht blockieren
  setTimeout(() => process.exit(1), 10_000).unref();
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
