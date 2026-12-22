import { mkdir, rm, writeFile } from 'node:fs/promises';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import { db, pool } from '../../src/db/client';
import { orders } from '../../src/db/schema';
import { ORIGIN, resetDb, signUp } from '../helpers';
import { cubeFile, filesIn, tempDir, upload } from './support';

const app = createApp();

beforeEach(async () => {
  await resetDb();
  await rm(config.uploadDir, { recursive: true, force: true });
  await mkdir(config.uploadDir, { recursive: true });
});

afterAll(async () => {
  await rm(config.uploadDir, { recursive: true, force: true });
  await pool.end();
});

describe('Grenzen beim Upload', () => {
  it('nimmt genau die Höchstgröße an, ein Byte mehr nicht', async () => {
    const cube = await cubeFile();
    const exact = createApp({ maxUploadBytes: cube.length });
    const { cookie } = await signUp(exact);
    expect((await upload(exact, cookie, cube)).status).toBe(201);
    const over = await upload(exact, cookie, Buffer.concat([cube, Buffer.from('\n')]));
    expect(over.status).toBe(413);
    expect(over.body.error.code).toBe('FILE_TOO_LARGE');
    expect(await filesIn(tempDir)).toEqual([]);
    expect(await db.select().from(orders)).toHaveLength(1);
  });

  it('meldet einen leeren Dateinamen als fehlende oder falsche Datei', async () => {
    const { cookie } = await signUp(app);
    const response = await request(app)
      .post('/api/v1/orders/upload')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .set('Content-Type', 'multipart/form-data; boundary=abc')
      .send('--abc\r\nContent-Disposition: form-data; name="file"; filename=""\r\n\r\nx\r\n--abc--\r\n');
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(await filesIn(tempDir)).toEqual([]);
  });

  it('kürzt Emoji-Namen ohne halbe Zeichen und vereinheitlicht NFD', async () => {
    const { cookie } = await signUp(app);
    const cube = await cubeFile();
    const emoji = await upload(app, cookie, cube, `${'😀'.repeat(300)}.stl`);
    expect(emoji.status).toBe(201);
    expect(emoji.body.data.fileName).toBe(`${'😀'.repeat(251)}.stl`);
    const nfd = await upload(app, cookie, cube, 'Wu\u0308rfel.stl');
    expect(nfd.body.data.fileName).toBe('W\u00fcrfel.stl');
    const dots = await upload(app, cookie, cube, '....stl');
    expect(dots.body.data.fileName).toBe('....stl');
    expect((await upload(app, cookie, cube, '....')).status).toBe(415);
  });

  it('verarbeitet fünf gleichzeitige Uploads derselben Datei einzeln', async () => {
    const { cookie } = await signUp(app);
    const cube = await cubeFile();
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => upload(app, cookie, cube))
    );
    expect(responses.map((response) => response.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(responses.map((response) => response.body.data.id)).size).toBe(5);
    expect(await filesIn(config.uploadDir)).toHaveLength(5);
    expect(await filesIn(tempDir)).toEqual([]);
  });

  it('antwortet ohne Absturz, wenn der Speicherordner nicht nutzbar ist', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { cookie } = await signUp(app);
    const cube = await cubeFile();
    // Fehlender Ordner wird neu angelegt
    await rm(config.uploadDir, { recursive: true, force: true });
    expect((await upload(app, cookie, cube)).status).toBe(201);
    // Eine Datei an seiner Stelle: nicht beschreibbar
    await rm(config.uploadDir, { recursive: true, force: true });
    await writeFile(config.uploadDir, 'x');
    const response = await upload(app, cookie, cube);
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(response.text).not.toContain('printhive-test');
    expect(await db.select().from(orders)).toHaveLength(1);
    await rm(config.uploadDir, { force: true });
    log.mockRestore();
  });
});
