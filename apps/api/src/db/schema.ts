import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  timestamp,
  boolean,
  real,
  jsonb,
  index,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { BoundingBox } from '@printhive/shared-types';

// Benutzerrollen wie in shared-types UserRole
export const userRoleEnum = pgEnum('user_role', ['customer', 'operator', 'admin']);

// Werte wie shared-types OrderStatus, bei Aenderung beide anpassen
export const orderStatusEnum = pgEnum('order_status', [
  'DRAFT',
  'SUBMITTED',
  'PRINTING',
  'DONE',
  'REJECTED',
  'ARCHIVED',
]);

// Materialliste laut Entscheidung E15
export const materialEnum = pgEnum('material', ['PLA', 'PETG']);

// Ergebnis der Mesh-Pruefung wie in shared-types CheckStatus
export const checkStatusEnum = pgEnum('check_status', ['PENDING', 'PASSED', 'FAILED']);

// Benutzer-Tabelle im Format von Better-Auth (E07), dort das "user"-Modell.
// Passwoerter, Sitzungen und Codes liegen in accounts, sessions und verifications.
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  role: userRoleEnum('role').notNull().default('customer'),
  // Sperre wie im Better-Auth-Admin-Plugin (/F90/)
  banned: boolean('banned').notNull().default(false),
  banReason: text('ban_reason'),
  banExpires: timestamp('ban_expires', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('sessions_user_id_idx').on(table.userId)]
);

// Anmeldewege je Benutzer, hier liegt der Passwort-Hash
export const accounts = pgTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('accounts_user_id_idx').on(table.userId)]
);

export const verifications = pgTable(
  'verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('verifications_identifier_idx').on(table.identifier)]
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    fileName: text('file_name').notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull(),
    fileKey: text('file_key').notNull(),
    // Material und Farbe fehlen, solange der Auftrag ein Entwurf ist
    material: materialEnum('material'),
    color: text('color'),
    quantity: integer('quantity').notNull().default(1),
    note: text('note'),
    status: orderStatusEnum('status').notNull().default('DRAFT'),
    rejectReason: text('reject_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('orders_material_check', sql`${table.status} = 'DRAFT' OR ${table.material} IS NOT NULL`),
    check('orders_quantity_check', sql`${table.quantity} >= 1`),
    index('orders_user_id_created_at_idx').on(table.userId, table.createdAt),
    // Betreiber-Liste: nach Status filtern, aelteste zuerst
    index('orders_status_created_at_id_idx').on(table.status, table.createdAt, table.id),
    // Ohne Statusfilter: nur die offenen, sonst läse jede Seite erst das ganze Archiv
    index('orders_open_created_at_id_idx')
      .on(table.createdAt, table.id)
      .where(sql`${table.status} <> 'DRAFT' AND ${table.status} <> 'ARCHIVED'`),
  ]
);

export const orderStatusHistory = pgTable(
  'order_status_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    status: orderStatusEnum('status').notNull(),
    changedBy: text('changed_by').references(() => users.id, { onDelete: 'set null' }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('order_status_history_order_id_idx').on(table.orderId)]
);

// Werte sind leer, solange check_status PENDING ist
export const meshResults = pgTable('mesh_results', {
  orderId: uuid('order_id')
    .primaryKey()
    .references(() => orders.id, { onDelete: 'cascade' }),
  checkStatus: checkStatusEnum('check_status').notNull(),
  isWatertight: boolean('is_watertight'),
  fitsBuildVolume: boolean('fits_build_volume'),
  triangleCount: integer('triangle_count'),
  vertexCount: integer('vertex_count'),
  volumeCm3: real('volume_cm3'),
  bbox: jsonb('bbox').$type<BoundingBox>(),
  warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
  defectEdges: jsonb('defect_edges').$type<number[][]>().notNull().default([]),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
});
