import { Router } from 'express';
import type { UserDto } from '@printhive/shared-types';
import { requireAuth } from '../auth/middleware';
import { HttpError, sendData } from '../http';

export const meRouter = Router();

meRouter.get('/me', requireAuth, (req, res) => {
  const user = req.user;
  if (!user) {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Bitte melde dich an.');
  }
  sendData<UserDto>(res, {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  });
});
