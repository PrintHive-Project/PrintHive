import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { pool } from '../src/db/client';
import { ORIGIN } from './helpers';

const app = createApp();

afterAll(async () => {
  await pool.end();
});

describe('Health', () => {
  it('meldet 200, wenn die Datenbank antwortet', async () => {
    const response = await request(app).get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ success: true, data: { status: 'healthy' } });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('meldet 503 ohne Interna, wenn die Datenbank fehlt', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const query = vi.spyOn(pool, 'query').mockImplementationOnce(() => {
      throw new Error('geheim: connect ECONNREFUSED');
    });
    const response = await request(app).get('/api/v1/health');
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DATABASE_UNAVAILABLE');
    expect(response.text).not.toContain('geheim');
    query.mockRestore();
    log.mockRestore();
  });
});

describe('Fehlerformat', () => {
  it('antwortet auf kaputtes JSON mit 400', async () => {
    const response = await request(app)
      .post('/api/v1/health')
      .set('Origin', ORIGIN)
      .set('Content-Type', 'application/json')
      .send('{kaputt');
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ success: false, error: { code: 'INVALID_JSON' } });
  });

  it('antwortet auf unbekannte Adressen mit 404', async () => {
    const response = await request(app).get('/api/v1/gibt-es-nicht');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});

describe('loadConfig', () => {
  const base = {
    DATABASE_URL: 'postgres://localhost/x_test',
    BETTER_AUTH_SECRET: 'x'.repeat(32),
  };

  it('setzt Standardwerte', () => {
    const config = loadConfig(base);
    expect(config.port).toBe(5000);
    expect(config.apiUrl).toBe('http://localhost:5000');
    expect(config.webOrigins).toEqual(['http://localhost:3000']);
    expect(config.trustProxy).toBe(0);
    expect(config.maxUploadBytes).toBe(100 * 1024 * 1024);
    expect(config.buildVolume).toEqual({ x: 220, y: 220, z: 250 });
    expect(config.uploadDir.endsWith('storage')).toBe(true);
  });

  it('verlangt DATABASE_URL und ein langes Secret', () => {
    expect(() => loadConfig({ BETTER_AUTH_SECRET: base.BETTER_AUTH_SECRET })).toThrow(
      'DATABASE_URL'
    );
    expect(() => loadConfig({ DATABASE_URL: base.DATABASE_URL })).toThrow('BETTER_AUTH_SECRET');
    const short = 'kurz-und-geheim';
    expect(() => loadConfig({ ...base, BETTER_AUTH_SECRET: short })).toThrow('BETTER_AUTH_SECRET');
    expect(() => loadConfig({ ...base, BETTER_AUTH_SECRET: short })).not.toThrow(short);
  });

  it('verlangt in production API_URL und WEB_ORIGIN', () => {
    const production = { ...base, NODE_ENV: 'production' };
    expect(() => loadConfig(production)).toThrow('API_URL');
    expect(() => loadConfig({ ...production, API_URL: 'https://api.example.test' })).toThrow(
      'WEB_ORIGIN'
    );
  });

  it('lehnt ungültige Werte ab', () => {
    expect(() => loadConfig({ ...base, PORT: '5000abc' })).toThrow('PORT');
    expect(() => loadConfig({ ...base, TRUST_PROXY: '-1' })).toThrow('TRUST_PROXY');
    expect(() => loadConfig({ ...base, MAX_UPLOAD_MB: '0' })).toThrow('MAX_UPLOAD_MB');
    expect(() => loadConfig({ ...base, BUILD_VOLUME_MM: '220x220' })).toThrow('BUILD_VOLUME_MM');
    expect(() => loadConfig({ ...base, BUILD_VOLUME_MM: '220x0x250' })).toThrow('BUILD_VOLUME_MM');
    expect(() => loadConfig({ ...base, WEB_ORIGIN: '*' })).toThrow('WEB_ORIGIN');
  });
});
