import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, ne } from 'drizzle-orm';
import type {
  OperatorOrderDto,
  OrderDetailDto,
  OrderDto,
  OrderStatus,
  Page,
} from '@printhive/shared-types';
import type { AuthUser } from '../auth/middleware';
import { config } from '../config';
import { db } from '../db/client';
import { meshResults, orderStatusHistory, orders, users } from '../db/schema';
import { HttpError } from '../http';
import { MeshBusyError, MeshFormatError, analyzeMeshInWorker, type MeshFormat, type MeshReport } from './mesh';
import type { FileStorage } from './storage';

const LIST_LIMIT = 100;
const BUSY_RETRY_SECONDS = 30;
const OPERATOR_PAGE_SIZE = 50;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type OrderRow = typeof orders.$inferSelect;
type MeshRow = typeof meshResults.$inferSelect;

export interface Upload {
  userId: string;
  tempPath: string;
  fileName: string;
  fileSizeBytes: number;
}

// Der interne Speicherschluessel (fileKey) geht nie an den Client
// Defekte Kanten nicht in Listen, sonst werden sie riesig
export function toDto(order: OrderRow, mesh: MeshRow | null, withDefects = true): OrderDto {
  return {
    id: order.id,
    userId: order.userId,
    fileName: order.fileName,
    fileSizeBytes: order.fileSizeBytes,
    status: order.status,
    analysis: mesh
      ? {
          checkStatus: mesh.checkStatus,
          isWatertight: mesh.isWatertight,
          fitsBuildVolume: mesh.fitsBuildVolume,
          vertexCount: mesh.vertexCount,
          triangleCount: mesh.triangleCount,
          volumeCm3: mesh.volumeCm3,
          boundingBox: mesh.bbox,
          warnings: mesh.warnings,
          defectEdges: withDefects ? mesh.defectEdges : [],
        }
      : undefined,
    settings: order.material
      ? {
          material: order.material,
          color: order.color ?? undefined,
          quantity: order.quantity,
          note: order.note ?? undefined,
        }
      : undefined,
    rejectReason: order.rejectReason ?? undefined,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

// completed = false, wenn der Worker abgebrochen ist (Zeitlimit oder Absturz)
async function analyze(
  path: string,
  format: MeshFormat,
): Promise<{ report: MeshReport; completed: boolean }> {
  try {
    return { report: await analyzeMeshInWorker(path, format, config.buildVolume), completed: true };
  } catch (error) {
    if (error instanceof MeshFormatError) {
      throw new HttpError(422, 'INVALID_MODEL', error.message);
    }
    if (error instanceof MeshBusyError) {
      throw new HttpError(
        503,
        'BUSY',
        'Gerade werden zu viele Modelle geprüft. Bitte versuche es gleich noch einmal.',
        undefined,
        BUSY_RETRY_SECONDS
      );
    }
    console.error('Mesh-Prüfung abgebrochen:', error);
    return {
      completed: false,
      report: {
        checkStatus: 'PENDING',
        isWatertight: null,
        fitsBuildVolume: null,
        vertexCount: null,
        triangleCount: null,
        volumeCm3: null,
        boundingBox: null,
        warnings: ['Prüfung konnte nicht abgeschlossen werden.'],
        defectEdges: [],
      },
    };
  }
}

// Geprueft wird die Temp-Datei: FileStorage gibt keinen Pfad heraus, und kaputte
// Dateien landen so gar nicht erst im Speicher.
export async function createOrder(storage: FileStorage, upload: Upload): Promise<OrderDto> {
  const format: MeshFormat = upload.fileName.toLowerCase().endsWith('.obj') ? 'obj' : 'stl';
  const { report, completed } = await analyze(upload.tempPath, format);
  const fileKey = `${randomUUID()}.${format}`;
  try {
    await storage.save(fileKey, upload.tempPath);
    return await db.transaction(async (tx) => {
      const [order] = await tx
        .insert(orders)
        .values({
          userId: upload.userId,
          fileName: upload.fileName,
          fileSizeBytes: upload.fileSizeBytes,
          fileKey,
        })
        .returning();
      const [mesh] = await tx
        .insert(meshResults)
        .values({
          orderId: order.id,
          checkStatus: report.checkStatus,
          isWatertight: report.isWatertight,
          fitsBuildVolume: report.fitsBuildVolume,
          vertexCount: report.vertexCount,
          triangleCount: report.triangleCount,
          volumeCm3: report.volumeCm3,
          bbox: report.boundingBox,
          warnings: report.warnings,
          defectEdges: report.defectEdges,
          checkedAt: completed ? new Date() : null,
        })
        .returning();
      await tx
        .insert(orderStatusHistory)
        .values({ orderId: order.id, status: order.status, changedBy: upload.userId });
      return toDto(order, mesh);
    });
  } catch (error) {
    await storage.remove(fileKey).catch((removeError: unknown) => {
      console.error('Datei ohne Auftrag konnte nicht entfernt werden:', removeError);
    });
    throw error;
  }
}

export async function listOrders(userId: string): Promise<OrderDto[]> {
  const rows = await db
    .select()
    .from(orders)
    .leftJoin(meshResults, eq(meshResults.orderId, orders.id))
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(LIST_LIMIT);
  return rows.map((row) => toDto(row.orders, row.mesh_results, false));
}

export function orderNotFound(): HttpError {
  return new HttpError(404, 'ORDER_NOT_FOUND', 'Der angeforderte Druckauftrag existiert nicht.');
}

export function isStaff(user: AuthUser): boolean {
  return user.role === 'operator' || user.role === 'admin';
}

// Kunden sehen nur eigene Auftraege, Betreiber zusaetzlich alle ausser fremde Entwuerfe
export function canSee(user: AuthUser, order: OrderRow): boolean {
  return order.userId === user.id || (isStaff(user) && order.status !== 'DRAFT');
}

export async function findOrder(id: string): Promise<{ order: OrderRow; mesh: MeshRow | null }> {
  const [row] = UUID_PATTERN.test(id)
    ? await db
        .select()
        .from(orders)
        .leftJoin(meshResults, eq(meshResults.orderId, orders.id))
        .where(eq(orders.id, id))
    : [];
  if (!row) throw orderNotFound();
  return { order: row.orders, mesh: row.mesh_results };
}

// Fremde Auftraege sehen aus wie unbekannte
export async function getOrder(viewer: AuthUser, id: string): Promise<OrderDetailDto> {
  const { order, mesh } = await findOrder(id);
  if (!canSee(viewer, order)) throw orderNotFound();

  // Ohne changedBy: der Name des Bearbeiters geht niemanden etwas an
  const history = await db
    .select({
      status: orderStatusHistory.status,
      note: orderStatusHistory.note,
      createdAt: orderStatusHistory.createdAt,
    })
    .from(orderStatusHistory)
    .where(eq(orderStatusHistory.orderId, order.id))
    .orderBy(asc(orderStatusHistory.createdAt), asc(orderStatusHistory.id));

  return {
    ...toDto(order, mesh),
    history: history.map((entry) => ({
      status: entry.status,
      note: entry.note ?? undefined,
      createdAt: entry.createdAt.toISOString(),
    })),
  };
}

// Betreiber-Liste: nie Entwuerfe, ohne Filter auch nichts Archiviertes, aelteste zuerst
export async function listOperatorOrders(
  status: Exclude<OrderStatus, 'DRAFT'> | undefined,
  page: number
): Promise<Page<OperatorOrderDto>> {
  const filter = status
    ? eq(orders.status, status)
    : and(ne(orders.status, 'DRAFT'), ne(orders.status, 'ARCHIVED'));

  const [{ total }] = await db.select({ total: count() }).from(orders).where(filter);
  // Erst die Seite über den Index holen, dann verknüpfen
  const pageRows = db
    .select()
    .from(orders)
    .where(filter)
    .orderBy(asc(orders.createdAt), asc(orders.id))
    .limit(OPERATOR_PAGE_SIZE)
    .offset((page - 1) * OPERATOR_PAGE_SIZE)
    .as('page');
  const rows = await db
    .select()
    .from(pageRows)
    .innerJoin(users, eq(users.id, pageRows.userId))
    .leftJoin(meshResults, eq(meshResults.orderId, pageRows.id))
    .orderBy(asc(pageRows.createdAt), asc(pageRows.id));

  return {
    items: rows.map((row) => ({
      ...toDto(row.page, row.mesh_results, false),
      customer: { id: row.users.id, name: row.users.name, email: row.users.email },
    })),
    page,
    pageSize: OPERATOR_PAGE_SIZE,
    total,
  };
}
