import { eq } from 'drizzle-orm';
import type { AuthUser } from '../auth/middleware';
import { db } from '../db/client';
import { orders } from '../db/schema';
import { HttpError } from '../http';
import { UUID_PATTERN } from './orders';

// Eigentuemer immer, Betreiber und Admin alles ausser fremde Entwuerfe
export async function findDownload(
  user: AuthUser,
  orderId: string
): Promise<{ fileKey: string; fileName: string }> {
  const [order] = UUID_PATTERN.test(orderId)
    ? await db.select().from(orders).where(eq(orders.id, orderId))
    : [];
  const staff = user.role === 'operator' || user.role === 'admin';
  if (!order || (order.userId !== user.id && !(staff && order.status !== 'DRAFT'))) {
    throw new HttpError(404, 'ORDER_NOT_FOUND', 'Der angeforderte Druckauftrag existiert nicht.');
  }
  return { fileKey: order.fileKey, fileName: order.fileName };
}
