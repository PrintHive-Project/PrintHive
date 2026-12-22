// scrypt läuft im libuv-Pool (4 Threads). Ohne Grenze warten dahinter DNS-Auflösung
// (neue DB-Verbindungen) und alle Dateizugriffe.
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { HttpError } from '../http';

const MAX_PARALLEL = 2;
const MAX_WAITING = 200;
const BUSY_RETRY_SECONDS = 10;
let active = 0;
const waiting: Array<() => void> = [];

async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (active < MAX_PARALLEL) {
    active += 1;
  } else if (waiting.length < MAX_WAITING) {
    // Der Platz wird direkt weitergegeben, active bleibt unverändert
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    throw new HttpError(
      503,
      'BUSY',
      'Gerade melden sich zu viele an. Bitte versuche es gleich noch einmal.',
      undefined,
      BUSY_RETRY_SECONDS
    );
  }
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }
}

// Format und Parameter bleiben die von Better-Auth
export const passwordHashing = {
  hash: (password: string) => limited(() => hashPassword(password)),
  verify: (data: { hash: string; password: string }) => limited(() => verifyPassword(data)),
};
