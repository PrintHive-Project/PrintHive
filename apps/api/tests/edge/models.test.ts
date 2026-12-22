// Grenzfaelle der Modell-Pruefung (ohne Datenbank)
import { describe, expect, it } from 'vitest';
import { MeshFormatError, analyzeMesh } from '../../src/services/mesh';
import { asciiStlOf, binaryStlOf, box, flip, objOf, type Triangle } from '../unit/shapes';

const BUILD = { x: 220, y: 220, z: 250 };
const stl = (data: Buffer | string) => analyzeMesh(Buffer.from(data), 'stl', BUILD);
const obj = (data: Buffer | string) => analyzeMesh(Buffer.from(data), 'obj', BUILD);
const cube = box(10, 10, 10);
const ascii = asciiStlOf(cube).toString();

function declaring(count: number): Buffer {
  const data = binaryStlOf(cube);
  data.writeUInt32LE(count, 80);
  return data;
}

describe('STL-Format', () => {
  it.each([
    ['leere Datei', Buffer.alloc(0)],
    ['nur der Kopf (80 Byte)', Buffer.alloc(80)],
    ['Kopf mit Anzahl 12, ohne Dreiecke', declaring(12).subarray(0, 84)],
    ['Anzahl im Kopf zu groß', declaring(13)],
    ['Anzahl im Kopf zu klein', declaring(11)],
    ['Komma als Dezimalzeichen', ascii.replace('vertex 0 0 0', 'vertex 0,0 0 0')],
    ['NaN', ascii.replace('vertex 0 0 0', 'vertex NaN 0 0')],
    ['Infinity', ascii.replace('vertex 0 0 0', 'vertex Infinity 0 0')],
    ['OBJ-Inhalt', objOf(cube)],
    ['ZIP', Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(200, 7)])],
    ['PNG', Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(200)])],
  ])('lehnt ab: %s', (_name, data) => {
    expect(() => stl(data)).toThrow(MeshFormatError);
  });

  it('liest Tabs, CRLF, Großschreibung und Exponenten', () => {
    const text = ascii.toUpperCase().replaceAll(' 10', ' 1E1').replaceAll(' ', '\t');
    expect(stl(text.replaceAll('\n', '\r\n'))).toMatchObject({
      checkStatus: 'PASSED',
      volumeCm3: 1,
    });
    const tiny = asciiStlOf(box(0.001, 10, 10)).toString().replaceAll('0.001', '1e-3');
    expect(stl(tiny).boundingBox).toEqual({ x: 0.001, y: 10, z: 10 });
  });
});

describe('OBJ-Format', () => {
  it.each([
    ['nur Punkte', 'v 0 0 0\nv 1 0 0\nv 0 1 0\n'],
    ['nur Kommentare', '# leer\n# f 1 2 3\n'],
    ['Index 0', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 0 1 2\n'],
    ['relativer Index vor dem Anfang', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf -4 -2 -1\n'],
    ['Komma als Dezimalzeichen', 'v 0,5 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'],
    ['STL-Inhalt (ASCII)', ascii],
    ['STL-Inhalt (binär)', binaryStlOf(cube)],
  ])('lehnt ab: %s', (_name, data) => {
    expect(() => obj(data)).toThrow(MeshFormatError);
  });

  it('nimmt Vielecke mit 100 Ecken und Kommentare', () => {
    const ring = (z: number) =>
      Array.from({ length: 100 }, (_, i) => {
        const angle = (i / 100) * 2 * Math.PI;
        return `v ${20 * Math.cos(angle)} ${20 * Math.sin(angle)} ${z} # Ecke`;
      });
    const bottom = Array.from({ length: 100 }, (_, i) => 100 - i);
    const top = Array.from({ length: 100 }, (_, i) => 101 + i);
    const sides = Array.from({ length: 100 }, (_, i) => {
      const next = (i + 1) % 100;
      return `f ${i + 1} ${next + 1} ${next + 101} ${i + 101}`;
    });
    const text = [...ring(0), ...ring(10), `f ${bottom.join(' ')}`, `f ${top.join(' ')}`, ...sides];
    expect(obj(text.join('\n'))).toMatchObject({
      checkStatus: 'PASSED',
      triangleCount: 396,
      vertexCount: 200,
    });
  });
});

describe('Bauraum und Lage', () => {
  it.each([
    ['genau an der Grenze', [220, 220, 250], true],
    ['0,0001 mm zu breit und zu tief', [220.0001, 220.0001, 250], false],
    ['0,0001 mm zu hoch', [220, 220, 250.0001], false],
    ['nur gedreht passend', [250, 220, 220], true],
  ] as const)('%s', (_name, [x, y, z], fits) => {
    const report = stl(asciiStlOf(box(x, y, z)));
    expect(report.fitsBuildVolume).toBe(fits);
    expect(report.checkStatus).toBe(fits ? 'PASSED' : 'FAILED');
  });

  it('misst weit weg vom Ursprung richtig', () => {
    expect(stl(asciiStlOf(box(10, 10, 10, [1e7, -1e7, 1e7])))).toMatchObject({
      checkStatus: 'PASSED',
      boundingBox: { x: 10, y: 10, z: 10 },
      volumeCm3: 1,
    });
  });

  it('nimmt ein winziges Modell mit 0,01 mm an', () => {
    expect(stl(binaryStlOf(box(0.01, 0.01, 0.01))).checkStatus).toBe('PASSED');
  });
});

describe('Besondere Netze', () => {
  const check = (triangles: Triangle[]) => stl(asciiStlOf(triangles));

  it('wertet zwei Würfel mit gemeinsamer Kante als undicht', () => {
    expect(check([...cube, ...box(10, 10, 10, [10, 10, 0])]).checkStatus).toBe('FAILED');
  });

  it('lässt zwei Würfel mit gemeinsamem Punkt durch (jede Kante hat 2 Flächen)', () => {
    expect(check([...cube, ...box(10, 10, 10, [10, 10, 10])]).checkStatus).toBe('PASSED');
  });

  it('zieht den Hohlraum eines Würfels im Würfel ab', () => {
    expect(check([...cube, ...flip(box(4, 4, 4, [3, 3, 3]))])).toMatchObject({
      checkStatus: 'PASSED',
      volumeCm3: 0.936,
    });
  });

  it.each([
    ['eine doppelte Fläche', [...cube, cube[0]]],
    ['ein einzelnes Dreieck', [cube[0]]],
  ])('lehnt %s als undicht ab', (_name, triangles) => {
    expect(check(triangles)).toMatchObject({ checkStatus: 'FAILED', isWatertight: false });
  });
});
