/** Datei ist kein gültiges STL oder OBJ; die Meldung darf an den Nutzer gehen. */
export class MeshFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MeshFormatError';
  }
}
