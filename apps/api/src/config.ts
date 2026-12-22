import dotenv from 'dotenv';
import path from 'path';

// Gilt aus src und aus dist: drei Ebenen ueber diesem Ordner liegt das Monorepo
const repoRoot = path.resolve(__dirname, '../../..');

// Laedt .env aus dem Monorepo Root
dotenv.config({ path: path.join(repoRoot, '.env') });

export interface AppConfig {
  env: string;
  port: number;
  databaseUrl: string;
  authSecret: string;
  apiUrl: string;
  webOrigins: string[];
  trustProxy: number;
  uploadDir: string;
  maxUploadBytes: number;
  buildVolume: { x: number; y: number; z: number };
}

// Fehlermeldungen nennen nur den Variablennamen, nie den Wert
function parseInteger(name: string, value: string, min: number, max: number): number {
  const parsed = /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} ist ungültig: erwartet wird eine ganze Zahl von ${min} bis ${max}.`);
  }
  return parsed;
}

function parseOrigin(name: string, value: string): string {
  let url: URL | undefined;
  try {
    url = new URL(value.trim());
  } catch {
    url = undefined;
  }
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search) {
    throw new Error(`${name} ist ungültig: erwartet wird eine Adresse wie http://localhost:3000.`);
  }
  return url.origin;
}

function parseBuildVolume(value: string): AppConfig['buildVolume'] {
  const parts = value.trim().toLowerCase().split('x');
  const [x, y, z] = parts.map((part) => (/^\d+(\.\d+)?$/.test(part) ? Number(part) : NaN));
  if (parts.length !== 3 || !(x > 0) || !(y > 0) || !(z > 0)) {
    throw new Error('BUILD_VOLUME_MM ist ungültig: erwartet wird z. B. 220x220x250.');
  }
  return { x, y, z };
}

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const mode = env.NODE_ENV || 'development';

  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL ist nicht gesetzt. Bitte in der .env-Datei konfigurieren.');
  }
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
    throw new Error('BETTER_AUTH_SECRET fehlt oder ist kürzer als 32 Zeichen.');
  }
  if (mode === 'production') {
    for (const name of ['API_URL', 'WEB_ORIGIN']) {
      if (!env[name]) {
        throw new Error(`${name} muss in production gesetzt sein.`);
      }
    }
  }

  const port = parseInteger('PORT', env.PORT || '5000', 1, 65535);
  const webOrigins = (env.WEB_ORIGIN || 'http://localhost:3000')
    .split(',')
    .filter((entry) => entry.trim() !== '')
    .map((entry) => parseOrigin('WEB_ORIGIN', entry));
  if (webOrigins.length === 0) {
    throw new Error('WEB_ORIGIN ist ungültig: keine Adresse enthalten.');
  }

  return {
    env: mode,
    port,
    databaseUrl: env.DATABASE_URL,
    authSecret: env.BETTER_AUTH_SECRET,
    apiUrl: parseOrigin('API_URL', env.API_URL || `http://localhost:${port}`),
    webOrigins,
    trustProxy: parseInteger('TRUST_PROXY', env.TRUST_PROXY || '0', 0, 10),
    uploadDir: path.resolve(repoRoot, env.UPLOAD_DIR || 'storage'),
    maxUploadBytes: parseInteger('MAX_UPLOAD_MB', env.MAX_UPLOAD_MB || '100', 1, 1024) * 1024 * 1024,
    buildVolume: parseBuildVolume(env.BUILD_VOLUME_MM || '220x220x250'),
  };
}

export const config = loadConfig(process.env);
