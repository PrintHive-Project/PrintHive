const KEY_REGEX = /^[a-z0-9-]+\.(stl|obj)$/;

export function validateKey(key: string): void {
  if (!KEY_REGEX.test(key)) {
    throw new Error('Ungültiger Dateischlüssel.');
  }
}
