// Gemeinsame Helfer der Grenzfall-Tests
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { config } from '../../src/config';
import { ORIGIN } from '../helpers';

export const tempDir = path.join(config.uploadDir, 'tmp');

export const cubeFile = () =>
  readFile(path.resolve(__dirname, '../../../../packages/test-assets/sample_cube.stl'));

export async function filesIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}

export function upload(app: Express, cookie: string, content: Buffer, name = 'wuerfel.stl') {
  return request(app)
    .post('/api/v1/orders/upload')
    .set('Origin', ORIGIN)
    .set('Cookie', cookie)
    .attach('file', content, name);
}
