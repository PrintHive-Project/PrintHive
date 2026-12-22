import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { eq } from 'drizzle-orm';
import { config } from '../config';
import { db } from '../db/client';
import { accounts, sessions, users, verifications } from '../db/schema';

export const ACCOUNT_LOCKED_MESSAGE = 'Dieses Konto ist gesperrt.';

// Eine abgelaufene Sperre zaehlt nicht
export function isLocked(user: { banned?: boolean | null; banExpires?: Date | null }): boolean {
  return Boolean(user.banned) && (!user.banExpires || user.banExpires.getTime() > Date.now());
}

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: {
      user: users,
      session: sessions,
      account: accounts,
      verification: verifications,
    },
  }),
  basePath: '/api/v1/auth',
  baseURL: config.apiUrl,
  secret: config.authSecret,
  trustedOrigins: config.webOrigins,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    requireEmailVerification: false,
  },
  user: {
    // input: false, damit niemand sich selbst zum Admin macht oder entsperrt
    additionalFields: {
      role: { type: 'string', required: false, defaultValue: 'customer', input: false },
      banned: { type: 'boolean', required: false, defaultValue: false, input: false },
      banReason: { type: 'string', required: false, input: false, returned: false },
      banExpires: { type: 'date', required: false, input: false },
    },
  },
  // Auch eine uebrig gebliebene Sitzung eines gesperrten Kontos darf hier nichts mehr
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // Serveraufrufe (requireAuth) haben keinen Request und pruefen selbst
      if (!ctx.request || ctx.path === '/sign-out' || /^\/sign-(in|up)\//.test(ctx.path)) return;
      const session = await getSessionFromCtx(ctx, { disableRefresh: true });
      // getSessionFromCtx kennt die Zusatzfelder im Typ nicht
      if (session && isLocked(session.user as Parameters<typeof isLocked>[0])) {
        throw new APIError('FORBIDDEN', {
          code: 'ACCOUNT_LOCKED',
          message: ACCOUNT_LOCKED_MESSAGE,
        });
      }
    }),
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const [user] = await db
            .select({ banned: users.banned, banExpires: users.banExpires })
            .from(users)
            .where(eq(users.id, session.userId));
          if (user && isLocked(user)) {
            throw new APIError('FORBIDDEN', {
              code: 'ACCOUNT_LOCKED',
              message: ACCOUNT_LOCKED_MESSAGE,
            });
          }
        },
      },
    },
  },
  advanced: {
    useSecureCookies: config.env === 'production',
    defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
    // Better-Auth schaltet diese Pruefungen bei NODE_ENV=test sonst ab
    disableCSRFCheck: false,
    disableOriginCheck: false,
  },
  // Begrenzt wird in app.ts mit express-rate-limit
  rateLimit: { enabled: false },
  telemetry: { enabled: false },
});
