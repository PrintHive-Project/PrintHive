import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';
import { describe, expect, it } from 'vitest';
import { MeshFormatError, analyzeMesh, analyzeMeshInWorker } from '../../src/services/mesh';
import { analyzeMeshInWorker as runMeshInWorker } from '../../src/services/mesh/runner';
import type { BuildVolume } from '../../src/services/mesh';

const BUILD_VOLUME = { x: 220, y: 220, z: 250 };
const analyzeStl = (data: Buffer, volume: BuildVolume) => analyzeMesh(data, 'stl', volume);
const analyzeStlInWorker = (file: string, volume: BuildVolume) => analyzeMeshInWorker(file, 'stl', volume);
const SAMPLE_CUBE_PATH = path.resolve(__dirname, '../../../../packages/test-assets/sample_cube.stl');

// Erzeugt eine gueltige binaere STL-Datei mit n identischen Dreiecken
function binaryStl(triangles: number, size = 10, header = ''): Buffer {
  const buf = Buffer.alloc(84 + 50 * triangles);
  if (header.length > 0) {
    buf.write(header, 0, 80, 'utf8');
  }
  buf.writeUInt32LE(triangles, 80);

  if (triangles > 0) {
    const tri = Buffer.alloc(50);
    // 9 float32 LE ab Offset +12: (0,0,0), (size,0,0), (0,size,size)
    tri.writeFloatLE(0, 12);
    tri.writeFloatLE(0, 16);
    tri.writeFloatLE(0, 20);
    tri.writeFloatLE(size, 24);
    tri.writeFloatLE(0, 28);
    tri.writeFloatLE(0, 32);
    tri.writeFloatLE(0, 36);
    tri.writeFloatLE(size, 40);
    tri.writeFloatLE(size, 44);
    buf.fill(tri, 84);
  }

  return buf;
}

// Fuehrt einen Test mit eigenem temporaeren Verzeichnis aus und raeumt danach auf
async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'printhive-mesh-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

describe('analyzeStl', () => {
  it('prueft den Beispiel-Wuerfel vollstaendig', async () => {
    const cubeData = await fs.readFile(SAMPLE_CUBE_PATH);
    const report = analyzeStl(cubeData, BUILD_VOLUME);

    expect(report).toEqual({
      checkStatus: 'PASSED',
      isWatertight: true,
      fitsBuildVolume: true,
      vertexCount: 8,
      triangleCount: 12,
      volumeCm3: 8,
      boundingBox: { x: 20, y: 20, z: 20 },
      warnings: [],
      defectEdges: [],
    });
  });

  it('analysiert binaere STL mit 2 Dreiecken und Groesse 10', () => {
    const report = analyzeStl(binaryStl(2, 10), BUILD_VOLUME);

    expect(report.triangleCount).toBe(2);
    expect(report.boundingBox).toEqual({ x: 10, y: 10, z: 10 });
    expect(report.fitsBuildVolume).toBe(true);
  });

  it('erkennt binaere STL trotz Header "solid test" als binaer', () => {
    const report = analyzeStl(binaryStl(2, 10, 'solid test'), BUILD_VOLUME);

    expect(report.triangleCount).toBe(2);
    expect(report.boundingBox).toEqual({ x: 10, y: 10, z: 10 });
  });

  it('prueft Bauraumgrenzen fuer Groesse 300 und genau 220', () => {
    const tooLarge = analyzeStl(binaryStl(1, 300), BUILD_VOLUME);
    expect(tooLarge.fitsBuildVolume).toBe(false);

    const exactFit = analyzeStl(binaryStl(1, 220), BUILD_VOLUME);
    expect(exactFit.fitsBuildVolume).toBe(true);
  });

  describe('Fehlerfaelle (MeshFormatError)', () => {
    it('wirft bei abgeschnittener binaerer STL (letzte 10 Byte fehlen)', () => {
      const truncated = binaryStl(2, 10).subarray(0, -10);
      expect(() => analyzeStl(truncated, BUILD_VOLUME)).toThrow(MeshFormatError);
    });

    it('wirft bei nach der Haelfte abgeschnittenem ASCII-Wuerfel', async () => {
      const cubeData = await fs.readFile(SAMPLE_CUBE_PATH);
      const half = cubeData.subarray(0, Math.floor(cubeData.length / 2));
      expect(() => analyzeStl(half, BUILD_VOLUME)).toThrow(MeshFormatError);
    });

    it('wirft bei ASCII-STL ohne endsolid', () => {
      const data = Buffer.from(
        'solid test\n' +
          '  facet normal 0 0 1\n' +
          '    outer loop\n' +
          '      vertex 0 0 0\n' +
          '      vertex 10 0 0\n' +
          '      vertex 0 10 0\n' +
          '    endloop\n' +
          '  endfacet\n',
        'utf8',
      );
      expect(() => analyzeStl(data, BUILD_VOLUME)).toThrow(MeshFormatError);
    });

    it('wirft bei Facet mit nur 2 vertex-Zeilen', () => {
      const data = Buffer.from(
        'solid test\n' +
          '  facet normal 0 0 1\n' +
          '    outer loop\n' +
          '      vertex 0 0 0\n' +
          '      vertex 10 0 0\n' +
          '    endloop\n' +
          '  endfacet\n' +
          'endsolid test\n',
        'utf8',
      );
      expect(() => analyzeStl(data, BUILD_VOLUME)).toThrow(MeshFormatError);
    });

    it('wirft bei leerem Buffer', () => {
      expect(() => analyzeStl(Buffer.alloc(0), BUILD_VOLUME)).toThrow(MeshFormatError);
    });

    it('wirft bei einfacher Textdatei "Hallo Welt"', () => {
      expect(() => analyzeStl(Buffer.from('Hallo Welt', 'utf8'), BUILD_VOLUME)).toThrow(MeshFormatError);
    });

    it('wirft bei binaerer STL mit 0 Dreiecken', () => {
      expect(() => analyzeStl(binaryStl(0), BUILD_VOLUME)).toThrow(MeshFormatError);
    });

    it('wirft bei leerem ASCII-Solid ("solid x\\nendsolid x\\n")', () => {
      expect(() => analyzeStl(Buffer.from('solid x\nendsolid x\n', 'utf8'), BUILD_VOLUME)).toThrow(
        MeshFormatError,
      );
    });

    it('wirft bei NaN-Koordinate in binaerer STL', () => {
      const nanData = binaryStl(1, 10);
      nanData.writeFloatLE(Number.NaN, 84 + 12);
      expect(() => analyzeStl(nanData, BUILD_VOLUME)).toThrow(MeshFormatError);
    });

    it('wirft bei "nan" als ASCII-Koordinate', () => {
      const data = Buffer.from(
        'solid test\n' +
          '  facet normal 0 0 1\n' +
          '    outer loop\n' +
          '      vertex nan 0 0\n' +
          '      vertex 10 0 0\n' +
          '      vertex 0 10 0\n' +
          '    endloop\n' +
          '  endfacet\n' +
          'endsolid test\n',
        'utf8',
      );
      expect(() => analyzeStl(data, BUILD_VOLUME)).toThrow(MeshFormatError);
    });

    it('wirft bei "inf" als ASCII-Koordinate', () => {
      const data = Buffer.from(
        'solid test\n' +
          '  facet normal 0 0 1\n' +
          '    outer loop\n' +
          '      vertex inf 0 0\n' +
          '      vertex 10 0 0\n' +
          '      vertex 0 10 0\n' +
          '    endloop\n' +
          '  endfacet\n' +
          'endsolid test\n',
        'utf8',
      );
      expect(() => analyzeStl(data, BUILD_VOLUME)).toThrow(MeshFormatError);
    });
  });

  it('verarbeitet ASCII-STL mit CRLF, Grossschreibung und zwei solid-Bloecken', () => {
    const ascii = [
      'SOLID erster',
      '  FACET NORMAL 0 0 1',
      '    OUTER LOOP',
      '      VERTEX 0 0 0',
      '      VERTEX 10 0 0',
      '      VERTEX 0 10 5',
      '    ENDLOOP',
      '  ENDFACET',
      'ENDSOLID erster',
      'SOLID zweiter',
      '  FACET NORMAL 0 0 1',
      '    OUTER LOOP',
      '      VERTEX 0 0 0',
      '      VERTEX 20 0 0',
      '      VERTEX 0 15 10',
      '    ENDLOOP',
      '  ENDFACET',
      '  FACET NORMAL 0 0 1',
      '    OUTER LOOP',
      '      VERTEX 0 0 0',
      '      VERTEX 5 0 0',
      '      VERTEX 0 5 5',
      '    ENDLOOP',
      '  ENDFACET',
      'ENDSOLID zweiter',
      '',
    ].join('\r\n');

    const report = analyzeStl(Buffer.from(ascii, 'utf8'), BUILD_VOLUME);
    expect(report.triangleCount).toBe(3);
    expect(report.boundingBox).toEqual({ x: 20, y: 15, z: 10 });
  });
});

describe('analyzeStlInWorker', () => {
  it(
    'analysiert den Beispiel-Wuerfel im Worker',
    async () => {
      const report = await analyzeStlInWorker(SAMPLE_CUBE_PATH, BUILD_VOLUME);
      expect(report.triangleCount).toBe(12);
    },
    30_000,
  );

  it(
    'lehnt kaputte Datei mit MeshFormatError und fehlende Datei mit normalem Error ab',
    async () => {
      await withTempDir(async (dir) => {
        const brokenPath = path.join(dir, 'kaputt.stl');
        await fs.writeFile(brokenPath, Buffer.from('Hallo Welt', 'utf8'));

        const brokenErr: unknown = await analyzeStlInWorker(brokenPath, BUILD_VOLUME).catch(
          (err: unknown) => err,
        );
        expect(brokenErr).toBeInstanceOf(MeshFormatError);

        const missingPath = path.join(dir, 'fehlt.stl');
        const missingErr: unknown = await analyzeStlInWorker(missingPath, BUILD_VOLUME).catch(
          (err: unknown) => err,
        );
        expect(missingErr).toBeInstanceOf(Error);
        expect(missingErr).not.toBeInstanceOf(MeshFormatError);
      });
    },
    30_000,
  );

  it(
    'verarbeitet 5 parallele Auftraege (gueltig und kaputt) und danach einen weiteren',
    async () => {
      await withTempDir(async (dir) => {
        const valid1 = path.join(dir, 'valid1.stl');
        const valid2 = path.join(dir, 'valid2.stl');
        const valid3 = path.join(dir, 'valid3.stl');
        const broken1 = path.join(dir, 'broken1.stl');
        const broken2 = path.join(dir, 'broken2.stl');

        await Promise.all([
          fs.writeFile(valid1, binaryStl(2, 10)),
          fs.writeFile(valid2, binaryStl(4, 15)),
          fs.writeFile(valid3, binaryStl(6, 20)),
          fs.writeFile(broken1, binaryStl(2, 10).subarray(0, -10)),
          fs.writeFile(broken2, Buffer.from('ungueltig', 'utf8')),
        ]);

        const results = await Promise.allSettled([
          analyzeStlInWorker(valid1, BUILD_VOLUME),
          analyzeStlInWorker(broken1, BUILD_VOLUME),
          analyzeStlInWorker(valid2, BUILD_VOLUME),
          analyzeStlInWorker(broken2, BUILD_VOLUME),
          analyzeStlInWorker(valid3, BUILD_VOLUME),
        ]);

        expect(results[0].status).toBe('fulfilled');
        if (results[0].status === 'fulfilled') {
          expect(results[0].value.triangleCount).toBe(2);
        }

        expect(results[1].status).toBe('rejected');
        if (results[1].status === 'rejected') {
          expect(results[1].reason).toBeInstanceOf(MeshFormatError);
        }

        expect(results[2].status).toBe('fulfilled');
        if (results[2].status === 'fulfilled') {
          expect(results[2].value.triangleCount).toBe(4);
        }

        expect(results[3].status).toBe('rejected');
        if (results[3].status === 'rejected') {
          expect(results[3].reason).toBeInstanceOf(MeshFormatError);
        }

        expect(results[4].status).toBe('fulfilled');
        if (results[4].status === 'fulfilled') {
          expect(results[4].value.triangleCount).toBe(6);
        }

        // Folgeauftrag prueft, dass der Worker-Pool intakt bleibt
        const followUp = await analyzeStlInWorker(SAMPLE_CUBE_PATH, BUILD_VOLUME);
        expect(followUp.triangleCount).toBe(12);
      });
    },
    30_000,
  );

  it(
    'bricht bei timeoutMs=1 ohne MeshFormatError ab und gibt Platz fuer 3 Folgeauftraege frei',
    async () => {
      await withTempDir(async (dir) => {
        const slowPath = path.join(dir, 'slow.stl');
        await fs.writeFile(slowPath, binaryStl(100_000, 10));

        const timeoutErr: unknown = await runMeshInWorker(slowPath, 'stl', BUILD_VOLUME, 1).catch(
          (err: unknown) => err,
        );
        expect(timeoutErr).toBeInstanceOf(Error);
        expect(timeoutErr).not.toBeInstanceOf(MeshFormatError);

        const followUps = await Promise.all([
          analyzeStlInWorker(SAMPLE_CUBE_PATH, BUILD_VOLUME),
          analyzeStlInWorker(SAMPLE_CUBE_PATH, BUILD_VOLUME),
          analyzeStlInWorker(SAMPLE_CUBE_PATH, BUILD_VOLUME),
        ]);

        for (const report of followUps) {
          expect(report.triangleCount).toBe(12);
        }
      });
    },
    30_000,
  );

  it(
    'prueft 50 MB binaere STL im Worker in unter 10 Sekunden',
    async () => {
      await withTempDir(async (dir) => {
        const n = Math.floor((50 * 1024 * 1024 - 84) / 50);
        const filePath = path.join(dir, 'perf-50mb-bin.stl');
        await fs.writeFile(filePath, binaryStl(n, 10));

        const start = performance.now();
        const report = await analyzeStlInWorker(filePath, BUILD_VOLUME);
        const durationMs = performance.now() - start;

        console.log(`50 MB binaer: ${durationMs.toFixed(1)} ms`);
        expect(report.triangleCount).toBe(n);
        expect(durationMs).toBeLessThan(10_000);
      });
    },
    60_000,
  );

  it(
    'prueft 50 MB ASCII-STL im Worker in unter 10 Sekunden',
    async () => {
      await withTempDir(async (dir) => {
        const header = Buffer.from('solid perf\n', 'utf8');
        const footer = Buffer.from('endsolid perf\n', 'utf8');
        const facetBlock = Buffer.from(
          '  facet normal 0.000000e+00 0.000000e+00 1.000000e+00\n' +
            '    outer loop\n' +
            '      vertex 0.000000e+00 0.000000e+00 0.000000e+00\n' +
            '      vertex 1.000000e+01 0.000000e+00 0.000000e+00\n' +
            '      vertex 0.000000e+00 1.000000e+01 1.000000e+01\n' +
            '    endloop\n' +
            '  endfacet\n',
          'utf8',
        );

        const targetBytes = 50 * 1024 * 1024;
        const facetCount = Math.floor((targetBytes - header.length - footer.length) / facetBlock.length);
        const bodyBytes = facetCount * facetBlock.length;
        const content = Buffer.allocUnsafe(header.length + bodyBytes + footer.length);

        header.copy(content, 0);
        content.fill(facetBlock, header.length, header.length + bodyBytes);
        footer.copy(content, header.length + bodyBytes);

        const filePath = path.join(dir, 'perf-50mb-ascii.stl');
        await fs.writeFile(filePath, content);

        const start = performance.now();
        const report = await analyzeStlInWorker(filePath, BUILD_VOLUME);
        const durationMs = performance.now() - start;

        console.log(`50 MB ASCII: ${durationMs.toFixed(1)} ms`);
        expect(report.triangleCount).toBe(facetCount);
        expect(durationMs).toBeLessThan(10_000);
      });
    },
    60_000,
  );
});
