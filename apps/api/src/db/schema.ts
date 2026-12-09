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
} from 'drizzle-orm/pg-core';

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

// Entscheidung offen, siehe Issue #35
export const materialEnum = pgEnum('material', ['PLA', 'PETG']);

// Ergebnis der Mesh-Pruefung wie in shared-types CheckStatus
export const checkStatusEnum = pgEnum('check_status', ['PENDING', 'PASSED', 'FAILED']);

// Benutzer-Tabelle im Format von Better-Auth (E07): Better-Auth nutzt sie als
// "user"-Modell (modelName: 'users', Zusatzfeld role). Passwoerter, Sitzungen und
// Codes liegen in den Better-Auth-Tabellen account, session und verification (PR #37).
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  role: userRoleEnum('role').notNull().default('customer'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const orders = pgTable('orders', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id),
  fileName: text('file_name').notNull(),
  fileSizeBytes: integer('file_size_bytes').notNull(),
  fileKey: text('file_key').notNull(),
  material: materialEnum('material').notNull(),
  color: text('color').notNull(),
  quantity: integer('quantity').notNull(),
  note: text('note'),
  status: orderStatusEnum('status').notNull().default('DRAFT'),
  rejectReason: text('reject_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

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
  bbox: jsonb('bbox'),
  warnings: jsonb('warnings').notNull().default([]),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
});
