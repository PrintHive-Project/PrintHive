import crypto from 'crypto';
import { Router } from 'express';
import { db, UserRow } from '../db';
import { asyncHandler, HttpError, sendData } from '../http';
import { checkRealEmail } from '../services/emailCheck';
import {
  consumeCode, findUserByEmail, findUserById, hashPassword, issueCode, requireAuth, requireOperator,
  toAdminUserDto, toUserDto, validateName, validatePassword, verifyPassword,
} from '../services/auth';

export const usersRouter = Router();

usersRouter.use('/users', requireAuth);

const me = (res: { locals: Record<string, unknown> }) => res.locals.user as UserRow;

/** E-Mail gehört schon einem bestätigten Konto? Unbestätigte Registrierungen werden verdrängt. */
function assertEmailFree(email: string, ownId: string): void {
  const other = findUserByEmail(email);
  if (!other || other.id === ownId) return;
  if (other.email_verified) throw new HttpError(409, 'EMAIL_TAKEN', 'Diese E-Mail-Adresse wird bereits verwendet.');
  db.prepare('DELETE FROM users WHERE id = ?').run(other.id);
}

/**
 * PUT /users/me  { name, email }
 * Der Name wird sofort geändert. Eine neue E-Mail-Adresse wird erst nach Bestätigung per Code übernommen.
 */
usersRouter.put('/users/me', asyncHandler(async (req, res) => {
  const user = me(res);
  const name = validateName(req.body?.name);
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, user.id);
  const updated = { ...user, name };

  const requested = String(req.body?.email ?? '').trim().toLowerCase();
  if (!requested || requested === user.email.toLowerCase()) {
    sendData(res, { user: toUserDto(updated) });
    return;
  }
  const email = await checkRealEmail(requested);
  const other = findUserByEmail(email);
  if (other?.email_verified) throw new HttpError(409, 'EMAIL_TAKEN', 'Diese E-Mail-Adresse wird bereits verwendet.');
  const emailPending = await issueCode(updated, 'change_email', email);
  sendData(res, { user: toUserDto(updated), emailPending });
}));

/** POST /users/me/email/verify  { code } */
usersRouter.post('/users/me/email/verify', asyncHandler(async (req, res) => {
  const user = me(res);
  const row = consumeCode(user, 'change_email', req.body?.code);
  assertEmailFree(row.email, user.id);
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run(row.email, user.id);
  sendData(res, toUserDto({ ...user, email: row.email }));
}));

/** PUT /users/me/password  { oldPassword, newPassword }  - meldet alle anderen Geräte ab */
usersRouter.put('/users/me/password', asyncHandler(async (req, res) => {
  const user = me(res);
  if (!(await verifyPassword(String(req.body?.oldPassword ?? ''), user.password_hash))) {
    throw new HttpError(400, 'WRONG_PASSWORD', 'Das aktuelle Passwort ist falsch.');
  }
  const hash = await hashPassword(validatePassword(req.body?.newPassword));
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
  const ownHash = crypto.createHash('sha256').update(token).digest('hex');
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, ownHash);
  sendData(res, { changed: true });
}));

/** DELETE /users/me  { password } */
usersRouter.delete('/users/me', asyncHandler(async (req, res) => {
  const user = me(res);
  if (user.role !== 'customer') throw new HttpError(403, 'PROTECTED', 'Das Betreiberkonto kann nicht gelöscht werden.');
  if (!(await verifyPassword(String(req.body?.password ?? ''), user.password_hash))) {
    throw new HttpError(400, 'WRONG_PASSWORD', 'Das Passwort ist falsch.');
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  sendData(res, { deleted: true });
}));

/** GET /users  (nur Betreiber) */
usersRouter.get('/users', requireOperator, (_req, res) => {
  const rows = db.prepare('SELECT * FROM users ORDER BY created_at').all() as UserRow[];
  sendData(res, rows.map(toAdminUserDto));
});

/** DELETE /users/:id  (nur Betreiber) */
usersRouter.delete('/users/:id', requireOperator, (req, res) => {
  const user = findUserById(req.params.id);
  if (!user) throw new HttpError(404, 'NOT_FOUND', 'Konto nicht gefunden.');
  if (user.role !== 'customer') throw new HttpError(403, 'PROTECTED', 'Das Betreiberkonto kann nicht gelöscht werden.');
  db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  sendData(res, { deleted: true });
});
