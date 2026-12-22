import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config';
import { createStorage, isLocalStorage } from '../../src/services/storage';
import { contentDisposition, createLinkSigner } from '../../src/services/storage/links';

const SECRET = 'nur-im-test-0123456789-0123456789-abc';
const KEY = '11111111-2222-3333-4444-555555555555.stl';
const NAME = 'Würfel "groß" & 100% (neu).stl';

const baseEnv = {
  DATABASE_URL: 'postgres://nirgends/printhive_test',
  BETTER_AUTH_SECRET: SECRET,
};
const s3Env = {
  ...baseEnv,
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: 'http://speicher.intern:9000',
  S3_ACCESS_KEY: 'test-zugang',
  S3_SECRET_KEY: 'test-geheimnis',
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Speicher-Konfiguration', () => {
  it('nutzt ohne Angabe das Dateisystem und verlangt dann keine S3-Werte', () => {
    expect(loadConfig(baseEnv).storage).toEqual({ driver: 'filesystem' });
  });

  it('setzt bei s3 die Standardwerte', () => {
    expect(loadConfig(s3Env).storage).toEqual({
      driver: 's3',
      s3: {
        endpoint: 'http://speicher.intern:9000',
        publicEndpoint: 'http://speicher.intern:9000',
        accessKey: 'test-zugang',
        secretKey: 'test-geheimnis',
        region: 'eu-central-1',
        bucket: 'printhive-raw-models',
      },
    });
  });

  it('verlangt Adresse und Zugangsdaten ohne Standard-Passwort', () => {
    for (const name of ['S3_ENDPOINT', 'S3_ACCESS_KEY', 'S3_SECRET_KEY']) {
      expect(() => loadConfig({ ...s3Env, [name]: '' }), name).toThrow(name);
    }
  });

  it('lehnt unbekannten Treiber und ungültige Adressen ab, ohne Werte zu nennen', () => {
    expect(() => loadConfig({ ...baseEnv, STORAGE_DRIVER: 'ftp' })).toThrow('STORAGE_DRIVER');
    expect(() => loadConfig({ ...s3Env, S3_ENDPOINT: 'kein-url' })).toThrow('S3_ENDPOINT');
    expect(() => loadConfig({ ...s3Env, S3_PUBLIC_ENDPOINT: 'ftp://x' })).toThrow(
      'S3_PUBLIC_ENDPOINT'
    );
  });
});

describe('Signierter Link des Dateisystems', () => {
  const signer = createLinkSigner('http://localhost:5000', SECRET);
  const parts = () => {
    const url = new URL(signer.createUrl(KEY, NAME, 300));
    return {
      url,
      expires: url.searchParams.get('expires') ?? '',
      name: url.searchParams.get('name') ?? '',
      signature: url.searchParams.get('signature') ?? '',
    };
  };

  it('zeigt auf die API und prüft unverändert erfolgreich', () => {
    const { url, expires, name, signature } = parts();
    expect(url.origin).toBe('http://localhost:5000');
    expect(url.pathname).toBe(`/api/v1/files/${KEY}`);
    expect(Number(expires) - Date.now() / 1000).toBeGreaterThan(298);
    expect(Number(expires) - Date.now() / 1000).toBeLessThanOrEqual(300);
    expect(signer.verify(KEY, expires, name, signature)).toBe(NAME);
  });

  it('erkennt jede einzelne Änderung', () => {
    const { expires, name, signature } = parts();
    const flipped = (signature.startsWith('A') ? 'B' : 'A') + signature.slice(1);
    expect(signer.verify(KEY.replace('1', '9'), expires, name, signature)).toBeUndefined();
    expect(signer.verify(KEY, String(Number(expires) + 1), name, signature)).toBeUndefined();
    expect(signer.verify(KEY, `0${expires}`, name, signature)).toBeUndefined();
    expect(signer.verify(KEY, expires, `x${name}`, signature)).toBeUndefined();
    expect(signer.verify(KEY, expires, name, flipped)).toBeUndefined();
    expect(signer.verify(KEY, expires, name, signature.slice(0, -1))).toBeUndefined();
    expect(signer.verify(KEY, expires, name, `${signature}=`)).toBeUndefined();
    expect(signer.verify(KEY, expires, name, '')).toBeUndefined();
  });

  it('lehnt fehlende und mehrfache Parameter ab', () => {
    const { expires, name, signature } = parts();
    expect(signer.verify(KEY, undefined, name, signature)).toBeUndefined();
    expect(signer.verify(KEY, expires, [name, name], signature)).toBeUndefined();
    expect(signer.verify(KEY, expires, name, { a: signature })).toBeUndefined();
  });

  it('läuft genau zum Ablaufzeitpunkt ab', () => {
    const { expires, name, signature } = parts();
    const now = vi.spyOn(Date, 'now').mockReturnValue(Number(expires) * 1000 - 1);
    expect(signer.verify(KEY, expires, name, signature)).toBe(NAME);
    now.mockReturnValue(Number(expires) * 1000);
    expect(signer.verify(KEY, expires, name, signature)).toBeUndefined();
  });

  it('gilt nicht mit anderem Geheimnis', () => {
    const { expires, name, signature } = parts();
    const other = createLinkSigner('http://localhost:5000', `${SECRET}x`);
    expect(other.verify(KEY, expires, name, signature)).toBeUndefined();
  });
});

describe('Content-Disposition', () => {
  it('kodiert Umlaute und Sonderzeichen nach RFC 6266', () => {
    expect(contentDisposition('Öl "a"\\(1)*\'.stl')).toBe(
      'attachment; filename="_l _a__(1)*\'.stl"; ' +
        "filename*=UTF-8''%C3%96l%20%22a%22%5C%281%29%2A%27.stl"
    );
  });

  it('lässt keine Zeilenumbrüche oder Steuerzeichen durch', () => {
    const header = contentDisposition('a\r\nSet-Cookie: x=1\u0000.stl');
    expect(header).toMatch(/^[\x20-\x7e]+$/);
    expect(header).toContain('%0D%0A');
  });

  it('kommt mit leeren Namen und halben Surrogaten zurecht', () => {
    expect(contentDisposition('')).toContain('filename="download"');
    expect(() => contentDisposition('a\ud800.stl')).not.toThrow();
  });
});

// Signieren braucht keinen Server, deshalb hier offline geprueft
describe('Signierter Link des S3-Speichers', () => {
  it('nutzt die öffentliche Adresse, Pfad-Stil, Ablauf und Download-Kopf', async () => {
    const config = loadConfig({ ...s3Env, S3_PUBLIC_ENDPOINT: 'https://dateien.example.test' });
    const storage = createStorage(config);
    expect(isLocalStorage(storage)).toBe(false);

    const url = new URL(await storage.createDownloadUrl(KEY, NAME, 300));
    expect(url.origin).toBe('https://dateien.example.test');
    expect(url.pathname).toBe(`/printhive-raw-models/${KEY}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get('response-content-disposition')).toBe(contentDisposition(NAME));
    expect(url.searchParams.get('response-content-type')).toBe('application/octet-stream');
    expect(url.searchParams.has('x-amz-checksum-mode')).toBe(false);
    expect(url.href).not.toContain('test-geheimnis');
  });

  it('lehnt ungültige Schlüssel ab', async () => {
    const storage = createStorage(loadConfig(s3Env));
    await expect(storage.createDownloadUrl('../x.stl', NAME, 300)).rejects.toThrow();
  });
});
