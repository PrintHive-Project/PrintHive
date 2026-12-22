// Einzige Stelle für alle Aufrufe der API
import type { ApiResponse } from '@printhive/shared-types';

const BASE = `${process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:5000'}/api/v1`;

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

// Better-Auth antwortet englisch und ohne ApiResponse-Hülle
const AUTH_MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'E-Mail oder Passwort ist falsch.',
  INVALID_EMAIL: 'Die E-Mail-Adresse ist ungültig.',
  USER_ALREADY_EXISTS: 'Diese E-Mail-Adresse ist bereits vergeben.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'Diese E-Mail-Adresse ist bereits vergeben.',
  PASSWORD_TOO_SHORT: 'Das Passwort ist zu kurz (mindestens 8 Zeichen).',
  PASSWORD_TOO_LONG: 'Das Passwort ist zu lang (höchstens 128 Zeichen).',
  INVALID_NAME: 'Der Name braucht 1 bis 100 Zeichen.',
  // Registrieren meldet eine ungültige E-Mail-Adresse so
  VALIDATION_ERROR: 'Die Eingaben sind ungültig. Bitte prüfe die E-Mail-Adresse.',
  ACCOUNT_LOCKED: 'Dieses Konto ist gesperrt.',
};

type ErrorBody = Partial<ApiResponse<never>> & { code?: string };

function toError(body: ErrorBody | undefined, isAuth: boolean): ApiError {
  // Eigene Routen (auch das Rate-Limit unter /auth) liefern body.error
  if (body?.error) {
    const { code, message, details } = body.error;
    const fields =
      code === 'INVALID_INPUT' && typeof details === 'object' && details !== null
        ? Object.entries(details as Record<string, string[]>)
            .map(([field, messages]) => `${field}: ${messages.join(' ')}`)
            .join(' ')
        : '';
    return new ApiError(code, fields ? `${message} ${fields}` : message);
  }
  const code = body?.code ?? 'UNKNOWN';
  const known = isAuth ? AUTH_MESSAGES[code] : undefined;
  return new ApiError(code, known ?? 'Das hat nicht geklappt. Bitte versuche es noch einmal.');
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(BASE + path, { ...init, credentials: 'include' });
  } catch {
    throw new ApiError(
      'NETWORK',
      'Der Server ist nicht erreichbar. Bitte versuche es später noch einmal.'
    );
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (response.ok && body !== undefined) return body;

  const isAuth = path.startsWith('/auth/');
  const error = toError(body as ErrorBody | undefined, isAuth);
  // Sitzung weg oder Konto gesperrt: neu anmelden
  if (!isAuth && (response.status === 401 || error.code === 'ACCOUNT_LOCKED')) {
    // absichtlich neu laden, damit kein alter Zustand bleibt
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign('/login');
  }
  throw error;
}

export async function api<T>(path: string, method = 'GET', payload?: object | FormData): Promise<T> {
  const isForm = payload instanceof FormData;
  const body = await request(path, {
    method,
    headers: payload && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: isForm ? payload : payload && JSON.stringify(payload),
  });
  return (body as ApiResponse<T>).data as T;
}

async function authPost(path: string, payload: object): Promise<void> {
  await request(`/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export const signIn = (email: string, password: string) =>
  authPost('sign-in/email', { email, password });
export const signUp = (name: string, email: string, password: string) =>
  authPost('sign-up/email', { name, email, password });
export const signOut = () => authPost('sign-out', {});

export function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Es ist ein unerwarteter Fehler aufgetreten.';
}
