import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { eq } from 'drizzle-orm';
import { config } from '../config';
import { loggable } from '../log';
import { db } from '../db/client';
import { accounts, sessions, users, verifications } from '../db/schema';
import { passwordHashing } from './password';

export const ACCOUNT_LOCKED_MESSAGE = 'Dieses Konto ist gesperrt.';

// Eine abgelaufene Sperre zaehlt nicht
export function isLocked(user: { banned?: boolean | null; banExpires?: Date | null }): boolean {
  return Boolean(user.banned) && (!user.banExpires || user.banExpires.getTime() > Date.now());
}

const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;

// Better-Auth selbst begrenzt weder Name noch E-Mail
function checkName(name: unknown): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || trimmed.length > MAX_NAME_LENGTH || /\p{Cc}/u.test(trimmed)) {
    throw new APIError('BAD_REQUEST', {
      code: 'INVALID_NAME',
      message: `Der Name braucht 1 bis ${MAX_NAME_LENGTH} Zeichen.`,
    });
  }
  return trimmed;
}

function checkEmail(email: string): void {
  if (email.length > MAX_EMAIL_LENGTH) {
    throw new APIError('BAD_REQUEST', {
      code: 'INVALID_EMAIL',
      message: 'Die E-Mail-Adresse ist zu lang.',
    });
  }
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
    password: passwordHashing,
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
      // Wer das Passwort aendert, wirft alle anderen Sitzungen hinaus
      if (ctx.path === '/change-password') {
        return { context: { body: { ...ctx.body, revokeOtherSessions: true } } };
      }
    }),
  },
  databaseHooks: {
    user: {
      create: {
        // Ein Profilbild gibt es nicht, also auch keine fremden Adressen speichern
        before: async (user) => {
          checkEmail(user.email);
          return { data: { ...user, name: checkName(user.name), image: null } };
        },
      },
      update: {
        before: async (changes) => ({
          data: {
            ...changes,
            ...(changes.name !== undefined && { name: checkName(changes.name) }),
            ...(changes.image !== undefined && { image: null }),
          },
        }),
      },
    },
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
  logger: {
    log: (level, message, ...args) => {
      const write = level === 'error' || level === 'warn' ? level : 'log';
      console[write](`[Better Auth] ${String(loggable(message))}`, ...args.map(loggable));
    },
  },
  // Sonst gibt better-call unerwartete Fehler selbst und ungefiltert aus
  onAPIError: { throw: true },
});
