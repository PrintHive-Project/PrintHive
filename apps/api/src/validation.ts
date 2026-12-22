import { z } from 'zod';
import { HttpError } from './http';

const germanErrors = z.locales.de().localeError;

// Postgres kann das Zeichen NUL nicht speichern
export function textField(maxLength: number) {
  return z
    .string()
    .trim()
    .max(maxLength)
    .refine((value) => !value.includes('\u0000'), 'Enthält ein unerlaubtes Zeichen.');
}

// Fehler -> 400 INVALID_INPUT mit Meldungen je Feld
export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input, { error: germanErrors });
  if (result.success) return result.data;

  const details = new Map<string, string[]>();
  const add = (field: string, message: string) => {
    details.set(field, [...(details.get(field) ?? []), message]);
  };
  for (const issue of result.error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) add(key, 'Unbekanntes Feld.');
    } else {
      add(issue.path.join('.') || 'body', issue.message);
    }
  }
  throw new HttpError(400, 'INVALID_INPUT', 'Die Eingaben sind ungültig.', Object.fromEntries(details));
}

// Seitenzahl aus der Query, Standard 1
export const pageField = z
  .string()
  .regex(/^[1-9]\d{0,5}$/, 'Erwartet wird eine Seitenzahl ab 1.')
  .transform(Number)
  .default(1);
