import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import { pool } from '../../src/db/client';
import { resetDb, signUp } from '../helpers';
import { upload } from './support';

const app = createApp();

beforeAll(async () => {
  await resetDb();
  await mkdir(config.uploadDir, { recursive: true });
});

afterAll(async () => {
  await rm(config.uploadDir, { recursive: true, force: true });
  await pool.end();
});

describe('Download', () => {
  it.each(['sample_cube.stl', 'sample_cube.obj'])(
    'liefert %s Byte für Byte mit Umlauten und Anführungszeichen im Namen',
    async (asset) => {
      const content = await readFile(
        path.resolve(__dirname, '../../../../packages/test-assets', asset)
      );
      const { cookie } = await signUp(app);
      // Anfuehrungszeichen im multipart-Kopf wie im Browser als %22
      const name = `Öl "neu" (1)${path.extname(asset)}`;
      const created = await upload(app, cookie, content, name);
      expect(created.status).toBe(201);
      const stored: string = created.body.data.fileName;
      const link = await request(app)
        .get(`/api/v1/orders/${created.body.data.id}/download`)
        .set('Cookie', cookie);
      const url = new URL(link.body.data.url);
      const file = await request(app)
        .get(url.pathname + url.search)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });
      expect(file.status).toBe(200);
      expect(Buffer.compare(file.body, content)).toBe(0);
      const header = file.headers['content-disposition'];
      expect(header).toContain("filename*=UTF-8''%C3%96l%20");
      expect(decodeURIComponent(header.split("filename*=UTF-8''")[1])).toBe(stored);
    }
  );
});
