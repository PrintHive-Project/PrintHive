import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ORDER_STATUS_TRANSITIONS, type OrderDto } from '@printhive/shared-types';
import type { AuthUser } from '../auth/middleware';
import { db } from '../db/client';
import { materialEnum, orderStatusEnum, orderStatusHistory, orders } from '../db/schema';
import { HttpError } from '../http';
import { textField } from '../validation';
import { canSee, findOrder, orderNotFound, toDto } from './orders';

export const submitInput = z.strictObject({
  material: z.enum(materialEnum.enumValues),
  quantity: z.int().min(1).max(100),
  color: textField(50).optional(),
  note: textField(1000).optional(),
});

export const statusInput = z
  .strictObject({
    status: z.enum(orderStatusEnum.enumValues),
    reason: textField(1000).optional(),
  })
  .superRefine((input, context) => {
    const rejecting = input.status === 'REJECTED';
    if (rejecting && !input.reason) {
      context.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Bitte gib einen Ablehnungsgrund an.',
      });
    }
    if (!rejecting && input.reason !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Ein Grund ist nur beim Ablehnen erlaubt.',
      });
    }
  });

// Absenden (/F50/): nur der Eigentuemer, nur ein Entwurf mit bestandener Pruefung
export async function submitOrder(
  userId: string,
  id: string,
  input: z.infer<typeof submitInput>
): Promise<OrderDto> {
  const { order, mesh } = await findOrder(id);
  if (order.userId !== userId) throw orderNotFound();

  const alreadySubmitted = () =>
    new HttpError(409, 'INVALID_STATUS', 'Nur ein Entwurf kann abgesendet werden.');
  if (order.status !== 'DRAFT') throw alreadySubmitted();
  if (mesh?.checkStatus !== 'PASSED') {
    throw new HttpError(
      422,
      'MODEL_NOT_PRINTABLE',
      'Das Modell hat die Prüfung nicht bestanden und kann nicht gedruckt werden.'
    );
  }

  return db.transaction(async (tx) => {
    // Bedingung auf den alten Status: bei zwei gleichzeitigen Anfragen gewinnt nur eine
    const [updated] = await tx
      .update(orders)
      .set({
        status: 'SUBMITTED',
        material: input.material,
        quantity: input.quantity,
        color: input.color || null,
        note: input.note || null,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, order.id), eq(orders.status, 'DRAFT')))
      .returning();
    if (!updated) throw alreadySubmitted();
    await tx
      .insert(orderStatusHistory)
      .values({ orderId: updated.id, status: updated.status, changedBy: userId });
    return toDto(updated, mesh);
  });
}

// Statuswechsel durch Betreiber und Admin (/F70/, /F80/)
export async function changeStatus(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof statusInput>
): Promise<OrderDto> {
  const { order, mesh } = await findOrder(id);
  if (!canSee(actor, order)) throw orderNotFound();

  const invalid = () =>
    new HttpError(
      409,
      'INVALID_STATUS_TRANSITION',
      'Dieser Statuswechsel ist nicht (mehr) möglich.'
    );
  if (!ORDER_STATUS_TRANSITIONS[order.status].includes(input.status)) throw invalid();

  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(orders)
      .set({
        status: input.status,
        // Nur beim Ablehnen setzen, beim Archivieren bleibt der Grund erhalten
        rejectReason: input.status === 'REJECTED' ? input.reason : undefined,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, order.id), eq(orders.status, order.status)))
      .returning();
    if (!updated) throw invalid();
    await tx.insert(orderStatusHistory).values({
      orderId: updated.id,
      status: updated.status,
      changedBy: actor.id,
      note: input.reason,
    });
    return toDto(updated, mesh);
  });
}
