import crypto from 'crypto';
import { Router } from 'express';
import { db, UserRow } from '../db';
import { asyncHandler, HttpError, sendData } from '../http';
import { checkRealEmail } from '../services/emailCheck';
import {
  burnPasswordCheck, consumeCode, createSession, deleteSession, findUserByEmail, hashPassword, issueCode,
  purgeStaleRegistrations, requireAuth, toUserDto, validateName, validatePassword, verifyPassword,
} from '../services/auth';

export const authRouter = Router();

const normalizeEmail = (raw: unknown) => String(raw ?? '').trim().toLowerCase();

/**
 * POST /auth/register  { name, email, password }
 * Prüft die Adresse (Format, Wegwerf-Domain, MX-Eintrag) und schickt einen Bestätigungscode.
 * Das Konto ist erst nach POST /auth/register/verify nutzbar.
 */
authRouter.post('/auth/register', asyncHandler(async (req, res) => {
  const name = validateName(req.body?.name);
  const password = validatePassword(req.body?.password);
  const email = await checkRealEmail(req.body?.email);

  purgeStaleRegistrations();
  const existing = findUserByEmail(email);
  if (existing?.email_verified) {
    throw new HttpError(409, 'EMAIL_TAKEN', 'Diese E-Mail-Adresse ist bereits registriert.');
  }

  const passwordHash = await hashPassword(password);
  let user: UserRow;
  if (existing) {
    // Registrierung wurde schon begonnen, aber nicht bestätigt: Daten überschreiben
    db.prepare('UPDATE users SET name = ?, password_hash = ? WHERE id = ?').run(name, passwordHash, existing.id);
    user = { ...existing, name, password_hash: passwordHash };
  } else {
    user = {
      id: crypto.randomUUID(), name, email, password_hash: passwordHash,
      role: 'customer', email_verified: 0, created_at: new Date().toISOString(),
    };
    db.prepare('INSERT INTO users (id, name, email, password_hash, role, email_verified, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .run(user.id, user.name, user.email, user.password_hash, user.role, user.created_at);
  }

  try {
    sendData(res, await issueCode(user, 'register', email), 201);
  } catch (err) {
    if (!existing) db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    throw err;
  }
}));

/** POST /auth/register/verify  { email, code }  -> eingeloggte Sitzung */
authRouter.post('/auth/register/verify', asyncHandler(async (req, res) => {
  const user = findUserByEmail(normalizeEmail(req.body?.email));
  if (!user || user.email_verified) {
    throw new HttpError(400, 'NO_CODE', 'Es gibt keine offene Registrierung für diese E-Mail-Adresse.');
  }
  consumeCode(user, 'register', req.body?.code);
  db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(user.id);
  sendData(res, createSession({ ...user, email_verified: 1 }));
}));

/** POST /auth/register/resend  { email } */
authRouter.post('/auth/register/resend', asyncHandler(async (req, res) => {
  const user = findUserByEmail(normalizeEmail(req.body?.email));
  if (!user || user.email_verified) {
    throw new HttpError(400, 'NO_CODE', 'Es gibt keine offene Registrierung für diese E-Mail-Adresse.');
  }
  sendData(res, await issueCode(user, 'register', user.email));
}));

/** POST /auth/login  { email, password }  -> eingeloggte Sitzung */
authRouter.post('/auth/login', asyncHandler(async (req, res) => {
  const password = String(req.body?.password ?? '');
  const user = findUserByEmail(normalizeEmail(req.body?.email));
  if (!user) {
    await burnPasswordCheck(password);
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'E-Mail oder Passwort ist falsch.');
  }
  if (!(await verifyPassword(password, user.password_hash))) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'E-Mail oder Passwort ist falsch.');
  }
  if (!user.email_verified) {
    throw new HttpError(403, 'EMAIL_NOT_VERIFIED', 'Bitte bestätige zuerst deine E-Mail-Adresse.');
  }
  sendData(res, createSession(user));
}));

/** POST /auth/logout */
authRouter.post('/auth/logout', (req, res) => {
  deleteSession(req);
  sendData(res, { loggedOut: true });
});

/** GET /auth/me */
authRouter.get('/auth/me', requireAuth, (_req, res) => {
  sendData(res, toUserDto(res.locals.user as UserRow));
});
