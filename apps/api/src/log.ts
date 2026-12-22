// Datenbankfehler tragen die Werte der Abfrage (Sitzungstoken, E-Mail) in params und
// message. Ins Log kommen nur die Abfrage und die Ursache.
export function loggable(value: unknown): unknown {
  if (typeof value === 'string') return value.split('\nparams:')[0];
  // Better-Auth verpackt den Datenbankfehler als cause eines eigenen Fehlers
  for (let error = value; error instanceof Error; error = error.cause) {
    if ('query' in error && 'params' in error) {
      return `Datenbankfehler: ${String(error.cause)} (Abfrage: ${String(error.query)})`;
    }
  }
  return value;
}
