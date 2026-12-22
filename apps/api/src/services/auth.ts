import crypto from 'crypto';
import { promisify } from 'util';
import { NextFunction, Request, Response } from 'express';
import type { AdminUserDto, AuthSessionDto, UserDto, VerificationPendingDto } from '@printhive/shared-types';
import { config } from '../config';
import { db, EmailCodeRow, UserRow } from '../db';
import { HttpError } from '../http';
import { sendVerificationCode } from './mailer';

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();

// ---------- Passwörter (scrypt mit zufälligem Salt) ----------

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, saltHex, hashHex] = stored.split('$');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// Damit ein Login mit unbekannter E-Mail gleich lange dauert wie einer mit falschem Passwort
const DUMMY_HASH = hashPassword(crypto.randomUUID());
export async function burnPasswordCheck(password: string): Promise<void> {
  await verifyPassword(password, await DUMMY_HASH);
}

// ---------- Eingaben ----------

export function validateName(raw: unknown): string {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 1 || name.length > 80) throw new HttpError(400, 'INVALID_NAME', 'Bitte gib einen Namen mit höchstens 80 Zeichen ein.');
  return name;
}

export function validatePassword(raw: unknown): string {
  const pw = String(raw ?? '');
  if (pw.length < 8) throw new HttpError(400, 'WEAK_PASSWORD', 'Das Passwort muss mindestens 8 Zeichen lang sein.');
  if (pw.length > 200) throw new HttpError(400, 'INVALID_PASSWORD', 'Das Passwort ist zu lang.');
  return pw;
}

// ---------- Benutzer ----------

export const findUserByEmail = (email: string) =>
  db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;

export const findUserById = (id: string) =>
  db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;

export function toUserDto(u: UserRow): UserDto {
  return { id: u.id, name: u.name, email: u.email, role: u.role, createdAt: u.created_at };
}

export function toAdminUserDto(u: UserRow): AdminUserDto {
  return { ...toUserDto(u), emailVerified: u.email_verified === 1 };
}

/** Unbestätigte Registrierungen, die zu alt sind, wieder freigeben */
export function purgeStaleRegistrations(): void {
  const cutoff = new Date(Date.now() - config.auth.unverifiedHours * 3600_000).toISOString();
  db.prepare("DELETE FROM users WHERE email_verified = 0 AND role = 'customer' AND created_at < ?").run(cutoff);
}

/** Legt das Betreiberkonto an, falls es noch keins gibt */
export async function seedOperator(): Promise<void> {
  const exists = db.prepare("SELECT 1 FROM users WHERE role IN ('operator', 'admin') LIMIT 1").get();
  if (exists) return;
  const { name, email, password } = config.operator;
  db.prepare('INSERT INTO users (id, name, email, password_hash, role, email_verified, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
    .run('u-admin', name, email.toLowerCase(), await hashPassword(password), 'operator', now());
  console.log(`Betreiberkonto angelegt: ${email}`);
  if (config.env === 'production' && !process.env.OPERATOR_PASSWORD) {
    console.warn('WARNUNG: Das Betreiberkonto nutzt das Standardpasswort. Bitte OPERATOR_PASSWORD setzen.');
  }
}

// ---------- Bestätigungscodes ----------

const codeHash = (userId: string, code: string) => sha256(`${userId}:${code}`);

/** Erzeugt einen neuen 6-stelligen Code, speichert ihn (gehasht) und verschickt ihn. */
export async function issueCode(user: UserRow, purpose: EmailCodeRow['purpose'], email: string): Promise<VerificationPendingDto> {
  const existing = db.prepare('SELECT * FROM email_codes WHERE user_id = ? AND purpose = ?').get(user.id, purpose) as EmailCodeRow | undefined;
  if (existing && existing.email === email) {
    const wait = Math.ceil((Date.parse(existing.sent_at) + config.auth.resendCooldownSeconds * 1000 - Date.now()) / 1000);
    if (wait > 0) throw new HttpError(429, 'RESEND_TOO_SOON', `Bitte warte noch ${wait} Sekunden, bevor du einen neuen Code anforderst.`);
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = inMs(config.auth.codeMinutes * 60_000);

  // Erst senden, dann speichern: Schlägt der Versand fehl, bleibt der alte Code gültig
  await sendVerificationCode(email, user.name, code, purpose);
  db.prepare(`
    INSERT INTO email_codes (user_id, purpose, email, code_hash, attempts, sent_at, expires_at)
    VALUES (?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT (user_id, purpose) DO UPDATE SET
      email = excluded.email, code_hash = excluded.code_hash, attempts = 0,
      sent_at = excluded.sent_at, expires_at = excluded.expires_at
  `).run(user.id, purpose, email, codeHash(user.id, code), now(), expiresAt);

  return { email, codeExpiresAt: expiresAt };
}

/** Prüft einen Code. Bei Erfolg wird er gelöscht, bei Fehlversuchen hochgezählt. */
export function consumeCode(user: UserRow, purpose: EmailCodeRow['purpose'], rawCode: unknown): EmailCodeRow {
  const row = db.prepare('SELECT * FROM email_codes WHERE user_id = ? AND purpose = ?').get(user.id, purpose) as EmailCodeRow | undefined;
  if (!row) throw new HttpError(400, 'NO_CODE', 'Es gibt keinen offenen Bestätigungscode. Bitte fordere einen neuen an.');
  if (Date.parse(row.expires_at) < Date.now()) throw new HttpError(400, 'CODE_EXPIRED', 'Der Code ist abgelaufen. Bitte fordere einen neuen an.');
  if (row.attempts >= config.auth.codeMaxAttempts) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Zu viele Fehlversuche. Bitte fordere einen neuen Code an.');

  const code = String(rawCode ?? '').replace(/\s/g, '');
  const ok = /^\d{6}$/.test(code) &&
    crypto.timingSafeEqual(Buffer.from(codeHash(user.id, code)), Buffer.from(row.code_hash));
  if (!ok) {
    db.prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE user_id = ? AND purpose = ?').run(user.id, purpose);
    const left = config.auth.codeMaxAttempts - row.attempts - 1;
    throw new HttpError(400, 'WRONG_CODE', left > 0 ? `Der Code ist falsch. Noch ${left} Versuch(e).` : 'Der Code ist falsch. Bitte fordere einen neuen an.');
  }
  db.prepare('DELETE FROM email_codes WHERE user_id = ? AND purpose = ?').run(user.id, purpose);
  return row;
}

// ---------- Sitzungen ----------

export function createSession(user: UserRow): AuthSessionDto {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = inMs(config.auth.sessionDays * 24 * 3600_000);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), user.id, now(), expiresAt);
  return { token, expiresAt, user: toUserDto(user) };
}

function bearerToken(req: Request): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
  return m ? m[1] : null;
}

export function deleteSession(req: Request): void {
  const token = bearerToken(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

/** Middleware: nur für eingeloggte Benutzer. Der Benutzer liegt danach in res.locals.user */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = bearerToken(req);
  const user = token
    ? (db.prepare(`
        SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ? AND u.email_verified = 1
      `).get(sha256(token), now()) as UserRow | undefined)
    : undefined;
  if (!user) {
    next(new HttpError(401, 'UNAUTHORIZED', 'Bitte melde dich an.'));
    return;
  }
  res.locals.user = user;
  next();
}

export function requireOperator(_req: Request, res: Response, next: NextFunction): void {
  const user = res.locals.user as UserRow;
  if (user.role === 'customer') {
    next(new HttpError(403, 'FORBIDDEN', 'Kein Zugriff auf diesen Bereich.'));
    return;
  }
  next();
}
