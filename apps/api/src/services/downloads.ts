import type { AuthUser } from '../auth/middleware';
import { canSee, findOrder, orderNotFound } from './orders';

// Wer den Auftrag sehen darf, darf auch die Datei laden
export async function findDownload(
  user: AuthUser,
  orderId: string
): Promise<{ fileKey: string; fileName: string }> {
  const { order } = await findOrder(orderId);
  if (!canSee(user, order)) throw orderNotFound();
  return { fileKey: order.fileKey, fileName: order.fileName };
}
