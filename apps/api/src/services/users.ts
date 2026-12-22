import { and, asc, count, eq, ilike, ne, or, sql } from 'drizzle-orm';
import type { AdminUserDto, Page, UserRole } from '@printhive/shared-types';
import { isLocked } from '../auth/auth';
import { db } from '../db/client';
import { sessions, users } from '../db/schema';
import { HttpError } from '../http';

const PAGE_SIZE = 50;

type UserRow = typeof users.$inferSelect;

export interface UserChanges {
  role?: UserRole;
  banned?: boolean;
  banReason?: string;
}

// Eine abgelaufene Sperre zaehlt nicht
function toAdminDto(user: UserRow): AdminUserDto {
  const banned = isLocked(user);
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
    banned,
    banReason: banned ? (user.banReason ?? undefined) : undefined,
  };
}

function userNotFound(): HttpError {
  return new HttpError(404, 'USER_NOT_FOUND', 'Diesen Benutzer gibt es nicht.');
}

export async function listUsers(search: string, page: number): Promise<Page<AdminUserDto>> {
  // %, _ und \ sollen als normale Zeichen gesucht werden
  const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  const filter = search ? or(ilike(users.name, pattern), ilike(users.email, pattern)) : undefined;

  const [{ total }] = await db.select({ total: count() }).from(users).where(filter);
  const rows = await db
    .select()
    .from(users)
    .where(filter)
    .orderBy(asc(users.name), asc(users.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);

  return { items: rows.map(toAdminDto), page, pageSize: PAGE_SIZE, total };
}

// actorId = null: Aufruf vom Server aus (Skript user:role)
export async function updateUser(
  actorId: string | null,
  id: string,
  changes: UserChanges
): Promise<AdminUserDto> {
  if (id === actorId) {
    throw new HttpError(
      409,
      'OWN_ACCOUNT',
      'Rolle und Sperre des eigenen Kontos kannst du nicht ändern.'
    );
  }
  if (id.includes('\u0000')) throw userNotFound();

  return db.transaction(async (tx) => {
    // Alle Aenderungen an Rollen und Sperren laufen nacheinander
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('printhive:user-admin'))`);

    const [target] = await tx.select().from(users).where(eq(users.id, id)).for('update');
    if (!target) throw userNotFound();

    const role = changes.role ?? target.role;
    const banned = changes.banned ?? isLocked(target);
    if (changes.banReason !== undefined && !banned) {
      throw new HttpError(400, 'INVALID_INPUT', 'Ein Sperrgrund braucht eine Sperre.', {
        banReason: ['Nur zusammen mit einer Sperre erlaubt.'],
      });
    }

    const losesAdmin =
      target.role === 'admin' && !isLocked(target) && (role !== 'admin' || banned);
    if (losesAdmin) {
      const others = await tx
        .select({ banned: users.banned, banExpires: users.banExpires })
        .from(users)
        .where(and(eq(users.role, 'admin'), ne(users.id, id)));
      if (others.every(isLocked)) {
        throw new HttpError(409, 'LAST_ADMIN', 'Es muss mindestens ein aktiver Admin bleiben.');
      }
    }

    // Wer inzwischen selbst gesperrt oder kein Admin mehr ist, darf nichts mehr aendern
    if (actorId !== null) {
      const [actor] = await tx.select().from(users).where(eq(users.id, actorId));
      if (!actor || actor.role !== 'admin' || isLocked(actor)) {
        throw new HttpError(403, 'FORBIDDEN', 'Dafür fehlt dir die Berechtigung.');
      }
    }

    const [updated] = await tx
      .update(users)
      .set({
        role,
        // Sperren ist unbefristet, ein altes Ablaufdatum wuerde sie aufheben
        ...(changes.banned === true && { banned: true, banExpires: null }),
        ...(changes.banned === false && { banned: false, banExpires: null, banReason: null }),
        ...(changes.banReason !== undefined && { banReason: changes.banReason || null }),
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();

    if (changes.banned === true) {
      await tx.delete(sessions).where(eq(sessions.userId, id));
    }
    return toAdminDto(updated);
  });
}

export async function setRoleByEmail(email: string, role: UserRole): Promise<AdminUserDto> {
  // Better-Auth speichert E-Mail-Adressen klein geschrieben
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()));
  if (!user) {
    throw new HttpError(404, 'USER_NOT_FOUND', `Es gibt keinen Benutzer mit der E-Mail ${email}.`);
  }
  return updateUser(null, user.id, { role });
}
