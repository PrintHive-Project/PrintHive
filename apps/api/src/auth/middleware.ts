import type { RequestHandler } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import type { UserRole } from '@printhive/shared-types';
import { HttpError, asyncHandler } from '../http';
import { loggable } from '../log';
import { ACCOUNT_LOCKED_MESSAGE, auth, isLocked } from './auth';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

function isUserRole(value: unknown): value is UserRole {
  return value === 'admin' || value === 'operator' || value === 'customer';
}

export const requireAuth: RequestHandler = asyncHandler(async (req, res, next) => {
  const { headers, response } = await auth.api
    .getSession({ headers: fromNodeHeaders(req.headers), returnHeaders: true })
    // Ohne gueltige Sitzung kommt null. Ein Fehler heisst: die Datenbank antwortet nicht.
    .catch((error: unknown) => {
      console.error('Sitzung nicht pruefbar:', loggable(error));
      throw new HttpError(503, 'DATABASE_UNAVAILABLE', 'Die Datenbank ist nicht erreichbar.');
    });
  // Verlaengert Better-Auth die Sitzung, muss das neue Cookie zum Browser
  for (const cookie of headers.getSetCookie()) {
    res.append('Set-Cookie', cookie);
  }
  if (!response) {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Bitte melde dich an.');
  }
  const { user } = response;
  if (isLocked(user)) {
    throw new HttpError(403, 'ACCOUNT_LOCKED', ACCOUNT_LOCKED_MESSAGE);
  }
  req.user = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: isUserRole(user.role) ? user.role : 'customer',
    createdAt: user.createdAt,
  };
  next();
});

// Nach requireAuth verwenden
export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      next(new HttpError(403, 'FORBIDDEN', 'Dafür fehlt dir die Berechtigung.'));
      return;
    }
    next();
  };
}
