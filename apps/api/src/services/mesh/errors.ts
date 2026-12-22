/** Datei ist kein gültiges STL; die Meldung darf an den Nutzer gehen. */
export class StlFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StlFormatError';
  }
}
