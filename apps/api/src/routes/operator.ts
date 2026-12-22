import { Router } from 'express';
import { z } from 'zod';
import type { OperatorOrderDto, Page } from '@printhive/shared-types';
import { requireAuth, requireRole } from '../auth/middleware';
import { asyncHandler, sendData } from '../http';
import { listOperatorOrders } from '../services/orders';
import { pageField, parseInput } from '../validation';

const listQuery = z.strictObject({
  status: z.enum(['SUBMITTED', 'PRINTING', 'DONE', 'REJECTED', 'ARCHIVED']).optional(),
  page: pageField,
});

export const operatorRouter = Router();

operatorRouter.get(
  '/operator/orders',
  requireAuth,
  requireRole('operator', 'admin'),
  asyncHandler(async (req, res) => {
    const { status, page } = parseInput(listQuery, req.query);
    sendData<Page<OperatorOrderDto>>(res, await listOperatorOrders(status, page));
  })
);
