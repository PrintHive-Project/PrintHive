import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import type { UserRole } from '@printhive/shared-types';
import { db } from '../src/db/client';
import { users } from '../src/db/schema';

export const ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'Testpasswort-nur-im-Test-1';

export async function resetDb(): Promise<void> {
  await db.execute(
    sql`truncate table order_status_history, mesh_results, orders, sessions, accounts, verifications, users cascade`
  );
}

// Aus den Set-Cookie-Zeilen die Form fuer den Cookie-Header bauen
export function cookieFrom(response: request.Response): string {
  const lines: unknown = response.headers['set-cookie'];
  if (!Array.isArray(lines)) return '';
  return lines.map((line) => String(line).split(';')[0]).join('; ');
}

export async function signUp(
  app: Express,
  email = `${randomUUID()}@example.test`
): Promise<{ cookie: string; userId: string; email: string }> {
  const response = await request(app)
    .post('/api/v1/auth/sign-up/email')
    .set('Origin', ORIGIN)
    .send({ name: 'Test Person', email, password: PASSWORD });
  if (response.status !== 200) {
    throw new Error(`Registrierung fehlgeschlagen: ${response.status} ${response.text}`);
  }
  return { cookie: cookieFrom(response), userId: response.body.user.id, email };
}

export async function makeRole(userId: string, role: UserRole): Promise<void> {
  await db.update(users).set({ role }).where(eq(users.id, userId));
}
