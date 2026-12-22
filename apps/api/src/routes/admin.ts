import { Router } from 'express';
import { z } from 'zod';
import type { AdminUserDto, Page } from '@printhive/shared-types';
import { requireAuth, requireRole } from '../auth/middleware';
import { userRoleEnum } from '../db/schema';
import { asyncHandler, sendData } from '../http';
import { listUsers, updateUser } from '../services/users';
import { pageField, parseInput, textField } from '../validation';
import { currentUser } from './orders';

const listQuery = z.strictObject({
  search: textField(100).default(''),
  page: pageField,
});

const userChanges = z
  .strictObject({
    role: z.enum(userRoleEnum.enumValues).optional(),
    banned: z.boolean().optional(),
    banReason: textField(500).optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, 'Es wurde nichts zum Ändern angegeben.');

export const adminRouter = Router();

adminRouter.get(
  '/admin/users',
  requireAuth,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const { search, page } = parseInput(listQuery, req.query);
    sendData<Page<AdminUserDto>>(res, await listUsers(search, page));
  })
);

adminRouter.patch(
  '/admin/users/:id',
  requireAuth,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const changes = parseInput(userChanges, req.body);
    sendData<AdminUserDto>(res, await updateUser(currentUser(req).id, req.params.id, changes));
  })
);
