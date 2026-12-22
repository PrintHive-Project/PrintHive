import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

export const DOWNLOAD_CONTENT_TYPE = 'application/octet-stream';

// RFC 6266: ASCII-Ersatzname plus UTF-8-Name, damit nichts aus dem Kopf ausbrechen kann
export function contentDisposition(fileName: string): string {
  const name = Buffer.from(fileName, 'utf8').toString('utf8') || 'download';
  const ascii = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export interface LinkSigner {
  createUrl(key: string, fileName: string, expiresInSeconds: number): string;
  // Liefert den signierten Dateinamen oder undefined bei ungueltigem oder abgelaufenem Link
  verify(key: string, expires: unknown, name: unknown, signature: unknown): string | undefined;
}

export function createLinkSigner(apiUrl: string, secret: string): LinkSigner {
  // Eigener Schluessel nur fuer Links, getrennt von den Sitzungen
  const hmacKey = Buffer.from(hkdfSync('sha256', secret, '', 'printhive/download-link/v1', 32));
  const sign = (key: string, expires: string, name: string): string =>
    createHmac('sha256', hmacKey)
      .update(JSON.stringify([key, expires, name]))
      .digest('base64url');

  return {
    createUrl(key, fileName, expiresInSeconds) {
      const expires = String(Math.floor(Date.now() / 1000) + expiresInSeconds);
      const name = Buffer.from(fileName, 'utf8').toString('utf8');
      const url = new URL(`/api/v1/files/${key}`, apiUrl);
      url.search = new URLSearchParams({
        expires,
        name,
        signature: sign(key, expires, name),
      }).toString();
      return url.href;
    },

    verify(key, expires, name, signature) {
      if (typeof expires !== 'string' || typeof name !== 'string' || typeof signature !== 'string') {
        return undefined;
      }
      // Text vergleichen, nicht dekodierte Bytes: sonst gelten mehrere Schreibweisen
      const expected = Buffer.from(sign(key, expires, name));
      const given = Buffer.from(signature);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        return undefined;
      }
      return Date.now() < Number(expires) * 1000 ? name : undefined;
    },
  };
}
