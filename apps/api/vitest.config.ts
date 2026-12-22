import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/globalSetup.ts'],
    // Alle Testdateien teilen sich eine Datenbank
    fileParallelism: false,
    testTimeout: 30_000,
    // Alles fest gesetzt, damit eine lokale .env die Tests nicht veraendert
    env: {
      NODE_ENV: 'test',
      PORT: '5000',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
      BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
      API_URL: 'http://localhost:5000',
      WEB_ORIGIN: 'http://localhost:3000',
      TRUST_PROXY: '0',
      UPLOAD_DIR: path.join(os.tmpdir(), `printhive-test-${process.pid}`),
      MAX_UPLOAD_MB: '100',
      MIN_FREE_DISK_GB: '0',
      STORAGE_DRIVER: 'filesystem',
      BUILD_VOLUME_MM: '220x220x250',
    },
  },
});
