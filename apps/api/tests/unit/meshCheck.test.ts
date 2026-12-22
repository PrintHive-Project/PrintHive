import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { MeshFormatError, analyzeMesh, analyzeMeshInWorker } from '../../src/services/mesh';
import {
  asciiStlOf,
  binaryStlOf,
  box,
  flip,
  objOf,
  sphere,
  torus,
  tube,
  wedge,
  type Triangle,
} from './shapes';

const VOLUME = { x: 220, y: 220, z: 250 };
const ASSETS = path.resolve(__dirname, '../../../../packages/test-assets');
const THIN = 'Wandstärke stellenweise unter 0,8 mm.';

const check = (triangles: Triangle[]) => analyzeMesh(binaryStlOf(triangles), 'stl', VOLUME);
const checkObj = (text: string) => analyzeMesh(Buffer.from(text), 'obj', VOLUME);
const asset = async (name: string, format: 'stl' | 'obj') =>
  analyzeMesh(await fs.readFile(path.join(ASSETS, name)), format, VOLUME);

describe('Dichtheit, Volumen und Eckpunkte', () => {
  it('bewertet den Würfel in allen drei Formaten gleich', () => {
    const cube = box(20, 20, 20);
    const reports = [
      check(cube),
      analyzeMesh(asciiStlOf(cube), 'stl', VOLUME),
      analyzeMesh(asciiStlOf(cube, ' '), 'stl', VOLUME),
      analyzeMesh(objOf(cube), 'obj', VOLUME),
    ];
    for (const report of reports) {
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
    }
  });

  it.each([
    ['Kugel', sphere(10, 96, 48), (4 / 3) * Math.PI],
    ['Torus', torus(20, 5, 128, 64), (2 * Math.PI ** 2 * 20 * 25) / 1000],
    ['zwei getrennte Würfel', [...box(20, 20, 20), ...box(10, 10, 10, [40, 0, 0])], 9],
    ['Würfel mit Loch', tube(20, 10, 20), 6],
    ['Keil', wedge(20, 45, 20), 4],
    ['Würfel mit Hohlraum', [...box(20, 20, 20), ...flip(box(10, 10, 10, [5, 5, 5]))], 7],
    ['Würfel weit weg vom Ursprung', box(10, 10, 10, [100000, -100000, 50000]), 1],
  ] as [string, Triangle[], number][])('%s ist dicht, Volumen stimmt', (_name, shape, volume) => {
    const report = check(shape);
    expect(report.checkStatus).toBe('PASSED');
    expect(report.warnings).toEqual([]);
    expect(Math.abs((report.volumeCm3 as number) - volume) / volume).toBeLessThan(0.01);
  });

  it('meldet ein Loch mit den Randkanten', () => {
    const report = check(box(20, 20, 20).slice(1));
    expect(report).toMatchObject({ checkStatus: 'FAILED', isWatertight: false, volumeCm3: null });
    expect(report.warnings[0]).toBe('Das Modell ist nicht dicht: 3 Kanten sind offen oder mehrfach belegt.');
    expect(report.defectEdges).toHaveLength(3);
    expect(report.defectEdges.every((edge) => edge.length === 6)).toBe(true);
  });

  it('begrenzt defectEdges auf 500', () => {
    const open = sphere(10, 64, 32).filter((_, i) => i % 3 === 0);
    expect(check(open).defectEdges).toHaveLength(500);
  });

  it('wertet Kanten an 3 Flächen als undicht', () => {
    const cube = box(20, 20, 20);
    expect(check([...cube, cube[0]]).isWatertight).toBe(false);
  });

  it('warnt bei einzelnen umgedrehten Flächen ohne Fehler', () => {
    const cube = box(20, 20, 20);
    const report = check([...flip(cube.slice(0, 1)), ...cube.slice(1)]);
    expect(report).toMatchObject({ checkStatus: 'PASSED', isWatertight: true });
    expect(report.warnings).toEqual(['Die Flächennormalen sind uneinheitlich ausgerichtet.']);
  });

  it('nimmt beim umgestülpten Netz den Betrag', () => {
    const report = check(flip(box(20, 20, 20)));
    expect(report).toMatchObject({ checkStatus: 'PASSED', volumeCm3: 8 });
    expect(report.warnings).toEqual(['Alle Flächennormalen zeigen nach innen (Modell ist umgestülpt).']);
  });

  it('führt fast gleiche Punkte über das Raster zusammen', () => {
    const cube = box(20, 20, 20);
    cube[0] = [[0.0002, 0, 0], cube[0][1], cube[0][2]];
    const report = check(cube);
    expect(report).toMatchObject({ isWatertight: true, vertexCount: 8, defectEdges: [] });
    // Ab 0,001 mm Abstand bleibt es ein Loch
    cube[0] = [[0.01, 0, 0], cube[0][1], cube[0][2]];
    expect(check(cube).isWatertight).toBe(false);
  });

  it('behandelt -0 wie 0', () => {
    const report = checkObj(objOf(box(20, 20, 20)).toString().replace('v 0 0 0', 'v -0 -0 -0'));
    expect(report).toMatchObject({ isWatertight: true, vertexCount: 8 });
  });

  it('überspringt entartete Dreiecke mit Warnung', () => {
    const report = check([...box(20, 20, 20), [[0, 0, 0], [0, 0, 0], [20, 0, 0]]]);
    expect(report).toMatchObject({ checkStatus: 'PASSED', triangleCount: 13 });
    expect(report.warnings).toEqual(['Entartete Dreiecke übersprungen: 1.']);
    const onlyDegenerate = check([[[0, 0, 0], [0, 0, 0], [20, 0, 0]]]);
    expect(onlyDegenerate).toMatchObject({ checkStatus: 'FAILED', isWatertight: false });
  });
});

describe('Volumen null', () => {
  type Corner = Triangle[number];
  // Vier Ecken in einer (schraegen) Ebene, als float32 nicht ganz exakt
  const [a, b, c, d]: Corner[] = [[0.1, 0.2, 0.3], [30.7, 3.1, 7.9], [33.2, 24.6, 19.1], [2.6, 21.7, 11.5]];

  it.each([
    ['deckungsgleich, gegenläufig', [[a, b, c], [a, c, b]]],
    ['liegend', [[[0, 0, 0], [10, 0, 0], [0, 10, 0]], [[0, 0, 0], [0, 10, 0], [10, 0, 0]]]],
    ['schräg, andere Diagonale', [[a, b, c], [a, c, d], [b, a, d], [b, d, c]]],
    ['gleich gerichtet', [[a, b, c], [a, b, c]]],
  ] as [string, Triangle[]][])('lehnt ab: %s', (_name, shape) => {
    const report = check(shape);
    expect(report).toMatchObject({ checkStatus: 'FAILED', isWatertight: true });
    expect(report.warnings[0]).toBe('Das Modell hat kein Volumen.');
    expect(report.warnings.join()).not.toContain('umgestülpt');
  });

  it('lässt dünne echte Körper durch, auch schräg', () => {
    const tilt = (shape: Triangle[]): Triangle[] =>
      shape.map(
        (triangle) =>
          triangle.map(([x, y, z]) => [x * 0.8 - z * 0.6, y, x * 0.6 + z * 0.8]) as Triangle,
      );
    for (const shape of [box(50, 50, 0.2), box(200, 200, 0.2), tilt(box(100, 100, 0.2))]) {
      expect(check(shape).checkStatus).toBe('PASSED');
    }
  });

  it('hält einen halb umgedrehten Würfel nicht für volumenlos', () => {
    const cube = box(20, 20, 20);
    // Je Achse eine Seite gedreht: die Tetraedersumme wird 0
    const mixed = cube.map((t, i) => (Math.floor(i / 2) % 2 === 0 ? t : flip([t])[0]));
    expect(check(mixed)).toMatchObject({ checkStatus: 'PASSED', isWatertight: true });
  });
});

describe('Bauraum', () => {
  it('erlaubt jede achsparallele Lage und warnt beim Drehen', () => {
    const report = check(box(250, 10, 10));
    expect(report).toMatchObject({ checkStatus: 'PASSED', fitsBuildVolume: true });
    expect(report.warnings).toEqual(['Das Modell passt nur gedreht in den Bauraum.']);
  });

  it('lehnt zu große Modelle mit Grund ab', () => {
    const report = check(box(230, 230, 10));
    expect(report).toMatchObject({ checkStatus: 'FAILED', isWatertight: true, fitsBuildVolume: false });
    expect(report.warnings[0]).toBe(
      'Das Modell ist zu groß für den Bauraum (220 x 220 x 250 mm): 230 x 230 x 10 mm.',
    );
  });
});

describe('Wandstärke', () => {
  it.each([
    ['dünne Platte', box(50, 50, 0.5)],
    ['dünne Platte umgestülpt', flip(box(50, 50, 0.5))],
    ['dünnwandiges Rohr', tube(20, 19, 20)],
    ['dünnwandige Hohlkugel', [...sphere(10, 64, 32), ...flip(sphere(9.5, 64, 32))]],
  ])('warnt: %s', (_name, shape) => {
    const report = check(shape);
    expect(report.checkStatus).toBe('PASSED');
    expect(report.warnings).toContain(THIN);
  });

  it.each([
    ['Würfel', box(20, 20, 20)],
    ['1 mm Platte', box(50, 50, 1)],
    ['Kugel', sphere(10, 96, 48)],
    ['kleine Kugel', sphere(1, 64, 32)],
    ['Keil 45 Grad', wedge(20, 45, 20)],
    ['flacher Keil 20 Grad', wedge(20, 20, 20)],
    ['Torus', torus(20, 5, 128, 64)],
    ['umgestülpter Würfel', flip(box(20, 20, 20))],
  ])('kein Fehlalarm: %s', (_name, shape) => {
    expect(check(shape).warnings).not.toContain(THIN);
  });
});

describe('OBJ', () => {
  const corners = ['0 0 0', '10 0 0', '10 10 0', '0 10 0', '0 0 10', '10 0 10', '10 10 10', '0 10 10'];
  const quads = [[1, 4, 3, 2], [5, 6, 7, 8], [1, 2, 6, 5], [4, 8, 7, 3], [1, 5, 8, 4], [2, 3, 7, 6]];

  it.each(['', '/1', '//1', '/1/1'])('liest Vielecke mit Verweisform v%s', (suffix) => {
    const text = [
      '# Kommentar',
      'mtllib x.mtl',
      'o würfel',
      ...corners.map((c) => `v ${c} 1.0 0.5 0.5`),
      'vn 0 0 1',
      'v 99 99 99',
      ...quads.map((q) => `f ${q.map((i) => `${i}${suffix}`).join(' ')}`),
    ].join('\r\n');
    // Der unbenutzte Punkt zählt nicht
    expect(checkObj(text)).toMatchObject({
      checkStatus: 'PASSED',
      vertexCount: 8,
      triangleCount: 12,
      volumeCm3: 1,
      boundingBox: { x: 10, y: 10, z: 10 },
    });
  });

  it('versteht negative Verweise und Zeilenfortsetzung', () => {
    const text = [
      ...corners.map((c) => `v ${c}`),
      ...quads.map((q) => `f ${q.map((i) => i - 9).join(' \\\n ')}`),
      'f \\\r\n -8\\\n -7 -6',
    ].join('\n');
    expect(checkObj(text).triangleCount).toBe(13);
  });

  it.each([
    ['leer', ''],
    ['keine Flächen', 'v 0 0 0\nv 1 0 0\nv 0 1 0\n'],
    ['Verweis 0', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 0 1 2'],
    ['Verweis zu groß', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 4'],
    ['Verweis zu klein', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf -4 -2 -1'],
    ['Verweis ist Text', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf a b c'],
    ['2 Ecken', 'v 0 0 0\nv 1 0 0\nf 1 2'],
    ['fehlende Koordinate', 'v 0 0\nf 1 1 1'],
    ['Koordinate nan', 'v nan 0 0\nf 1 1 1'],
    ['Koordinate riesig', 'v 1e300 0 0\nf 1 1 1'],
    ['Text', 'das ist kein Modell'],
  ])('meldet Formatfehler: %s', (_name, text) => {
    expect(() => checkObj(text)).toThrow(MeshFormatError);
  });
});

describe('Testdateien', () => {
  it('liefern die im README beschriebenen Ergebnisse', async () => {
    expect(await asset('sample_cube.stl', 'stl')).toMatchObject({ checkStatus: 'PASSED', volumeCm3: 8 });
    expect(await asset('sample_cube.obj', 'obj')).toMatchObject({ checkStatus: 'PASSED', volumeCm3: 8 });
    expect(await asset('cube_open.stl', 'stl')).toMatchObject({ checkStatus: 'FAILED', isWatertight: false });
    expect(await asset('cube_oversize.stl', 'stl')).toMatchObject({
      checkStatus: 'FAILED',
      isWatertight: true,
      fitsBuildVolume: false,
    });
    await expect(asset('broken.stl', 'stl')).rejects.toThrow(MeshFormatError);
  });
});

// Torus direkt als Puffer: 2 * n * m Dreiecke
function largeTorus(n: number, m: number): Buffer {
  const buffer = Buffer.alloc(84 + 100 * n * m);
  buffer.writeUInt32LE(2 * n * m, 80);
  const points = new Float32Array(n * m * 3);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < m; j += 1) {
      const u = (i / n) * 2 * Math.PI;
      const v = (j / m) * 2 * Math.PI;
      const ring = 60 + 20 * Math.cos(v);
      points.set([ring * Math.cos(u), ring * Math.sin(u), 20 * Math.sin(v)], (i * m + j) * 3);
    }
  }
  let offset = 84;
  const write = (corners: number[]): void => {
    offset += 12;
    for (const corner of corners) {
      for (let axis = 0; axis < 3; axis += 1) {
        offset = buffer.writeFloatLE(points[corner * 3 + axis], offset);
      }
    }
    offset += 2;
  };
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < m; j += 1) {
      const a = i * m + j;
      const b = ((i + 1) % n) * m + j;
      const c = ((i + 1) % n) * m + ((j + 1) % m);
      const d = i * m + ((j + 1) % m);
      write([a, b, c]);
      write([a, c, d]);
    }
  }
  return buffer;
}

describe('Leistung (/Q10/)', () => {
  it(
    'prüft ein echtes 50-MB-Netz im Worker in unter 10 Sekunden',
    async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'printhive-perf-'));
      try {
        const file = path.join(dir, 'torus');
        const data = largeTorus(1024, 512);
        expect(data.length).toBeGreaterThan(50 * 1024 * 1024);
        await fs.writeFile(file, data);
        const start = performance.now();
        const report = await analyzeMeshInWorker(file, 'stl', VOLUME);
        const duration = performance.now() - start;
        console.log(`50 MB Torus: ${duration.toFixed(0)} ms`);
        expect(report).toMatchObject({
          checkStatus: 'PASSED',
          triangleCount: 1024 * 512 * 2,
          vertexCount: 1024 * 512,
          warnings: [],
        });
        expect(duration).toBeLessThan(10_000);
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    },
    60_000,
  );
});
