import { StlFormatError } from './errors';
import type { BuildVolume, MeshReport } from './types';

interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

interface Cursor {
  pos: number;
}

interface Word {
  start: number;
  end: number;
}

function createBounds(): Bounds {
  return {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity,
  };
}

function expandBounds(bounds: Bounds, x: number, y: number, z: number): void {
  if (x < bounds.minX) bounds.minX = x;
  if (x > bounds.maxX) bounds.maxX = x;
  if (y < bounds.minY) bounds.minY = y;
  if (y > bounds.maxY) bounds.maxY = y;
  if (z < bounds.minZ) bounds.minZ = z;
  if (z > bounds.maxZ) bounds.maxZ = z;
}

function roundToFourDecimals(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function buildReport(
  buildVolume: BuildVolume,
  triangleCount: number,
  bounds: Bounds,
): MeshReport {
  if (triangleCount === 0) {
    throw new StlFormatError('Die STL-Datei enthält keine Dreiecke.');
  }

  const sizeX = bounds.maxX - bounds.minX;
  const sizeY = bounds.maxY - bounds.minY;
  const sizeZ = bounds.maxZ - bounds.minZ;

  if (!Number.isFinite(sizeX) || !Number.isFinite(sizeY) || !Number.isFinite(sizeZ)) {
    throw new StlFormatError('Die Ausdehnung der STL-Datei ist nicht endlich.');
  }

  // Erst runden, damit Float-Rauschen nicht über den Bauraum entscheidet
  const boundingBox = {
    x: roundToFourDecimals(sizeX),
    y: roundToFourDecimals(sizeY),
    z: roundToFourDecimals(sizeZ),
  };
  const fitsBuildVolume =
    boundingBox.x <= buildVolume.x &&
    boundingBox.y <= buildVolume.y &&
    boundingBox.z <= buildVolume.z;

  return {
    checkStatus: 'PENDING',
    isWatertight: null,
    fitsBuildVolume,
    vertexCount: null,
    triangleCount,
    volumeCm3: null,
    boundingBox,
    warnings: ['Dichtheitsprüfung noch nicht verfügbar.'],
  };
}

// Binäres STL: Die Größe ist eindeutig, daher zuerst prüfen.
function isBinaryStl(data: Buffer): boolean {
  if (data.length < 84) {
    return false;
  }
  const triangleCount = data.readUInt32LE(80);
  return 84 + 50 * triangleCount === data.length;
}

function analyzeBinaryStl(
  data: Buffer,
  buildVolume: BuildVolume,
  triangleCount: number,
): MeshReport {
  const bounds = createBounds();

  for (let i = 0; i < triangleCount; i += 1) {
    // 12 Byte Normale überspringen, danach 3 Eckpunkte mit je 3 float32.
    const vertexBase = 84 + i * 50 + 12;
    for (let v = 0; v < 3; v += 1) {
      const offset = vertexBase + v * 12;
      const x = data.readFloatLE(offset);
      const y = data.readFloatLE(offset + 4);
      const z = data.readFloatLE(offset + 8);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new StlFormatError('Die STL-Datei enthält eine ungültige Koordinate.');
      }
      expandBounds(bounds, x, y, z);
    }
  }

  return buildReport(buildVolume, triangleCount, bounds);
}

function isSeparator(byte: number): boolean {
  return byte === 32 || (byte >= 9 && byte <= 13);
}

function skipSeparators(data: Buffer, cursor: Cursor): void {
  const length = data.length;
  while (cursor.pos < length && isSeparator(data[cursor.pos])) {
    cursor.pos += 1;
  }
}

function readWord(data: Buffer, cursor: Cursor): Word | null {
  skipSeparators(data, cursor);
  if (cursor.pos >= data.length) {
    return null;
  }
  const start = cursor.pos;
  while (cursor.pos < data.length && !isSeparator(data[cursor.pos])) {
    cursor.pos += 1;
  }
  return { start, end: cursor.pos };
}

function matchesKeyword(data: Buffer, word: Word, keyword: string): boolean {
  if (word.end - word.start !== keyword.length) {
    return false;
  }
  for (let i = 0; i < keyword.length; i += 1) {
    let byte = data[word.start + i];
    if (byte >= 65 && byte <= 90) {
      byte += 32;
    }
    if (byte !== keyword.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function expectKeyword(
  data: Buffer,
  cursor: Cursor,
  keyword: string,
  message: string,
): void {
  const word = readWord(data, cursor);
  if (word === null || !matchesKeyword(data, word, keyword)) {
    throw new StlFormatError(message);
  }
}

function readFiniteNumber(data: Buffer, cursor: Cursor): number {
  const word = readWord(data, cursor);
  if (word === null) {
    throw new StlFormatError('Die STL-Datei enthält eine unvollständige Koordinate.');
  }
  // Nur das jeweilige Wort umwandeln, nie die ganze Datei.
  const value = Number(data.toString('latin1', word.start, word.end));
  if (!Number.isFinite(value)) {
    throw new StlFormatError('Die STL-Datei enthält eine ungültige Koordinate.');
  }
  return value;
}

function skipRestOfLine(data: Buffer, cursor: Cursor): void {
  const length = data.length;
  while (
    cursor.pos < length &&
    data[cursor.pos] !== 10 &&
    data[cursor.pos] !== 13
  ) {
    cursor.pos += 1;
  }
  if (cursor.pos < length) {
    if (
      data[cursor.pos] === 13 &&
      cursor.pos + 1 < length &&
      data[cursor.pos + 1] === 10
    ) {
      cursor.pos += 2;
    } else {
      cursor.pos += 1;
    }
  }
}

function analyzeAsciiStl(data: Buffer, buildVolume: BuildVolume): MeshReport {
  const cursor: Cursor = { pos: 0 };
  // UTF-8-BOM überspringen.
  if (
    data.length >= 3 &&
    data[0] === 0xef &&
    data[1] === 0xbb &&
    data[2] === 0xbf
  ) {
    cursor.pos = 3;
  }

  const bounds = createBounds();
  let triangleCount = 0;

  for (;;) {
    skipSeparators(data, cursor);
    if (cursor.pos >= data.length) {
      break;
    }

    expectKeyword(
      data,
      cursor,
      'solid',
      'Ungültiges ASCII-STL: "solid" erwartet.',
    );
    // Name bis Zeilenende überspringen.
    skipRestOfLine(data, cursor);

    for (;;) {
      const word = readWord(data, cursor);
      if (word === null) {
        throw new StlFormatError('Ungültiges ASCII-STL: "endsolid" fehlt.');
      }

      if (matchesKeyword(data, word, 'endsolid')) {
        skipRestOfLine(data, cursor);
        break;
      }

      if (!matchesKeyword(data, word, 'facet')) {
        throw new StlFormatError(
          'Ungültiges ASCII-STL: "facet" oder "endsolid" erwartet.',
        );
      }

      expectKeyword(
        data,
        cursor,
        'normal',
        'Ungültiges ASCII-STL: "normal" erwartet.',
      );
      // Normalenwerte nur lesen, nicht prüfen.
      for (let i = 0; i < 3; i += 1) {
        if (readWord(data, cursor) === null) {
          throw new StlFormatError(
            'Ungültiges ASCII-STL: Unvollständige Normale.',
          );
        }
      }

      expectKeyword(
        data,
        cursor,
        'outer',
        'Ungültiges ASCII-STL: "outer" erwartet.',
      );
      expectKeyword(
        data,
        cursor,
        'loop',
        'Ungültiges ASCII-STL: "loop" erwartet.',
      );

      for (let v = 0; v < 3; v += 1) {
        expectKeyword(
          data,
          cursor,
          'vertex',
          'Ungültiges ASCII-STL: "vertex" erwartet.',
        );
        const x = readFiniteNumber(data, cursor);
        const y = readFiniteNumber(data, cursor);
        const z = readFiniteNumber(data, cursor);
        expandBounds(bounds, x, y, z);
      }

      expectKeyword(
        data,
        cursor,
        'endloop',
        'Ungültiges ASCII-STL: "endloop" erwartet.',
      );
      expectKeyword(
        data,
        cursor,
        'endfacet',
        'Ungültiges ASCII-STL: "endfacet" erwartet.',
      );

      triangleCount += 1;
    }
  }

  if (triangleCount === 0) {
    throw new StlFormatError('Die STL-Datei enthält keine Dreiecke.');
  }

  return buildReport(buildVolume, triangleCount, bounds);
}

export function analyzeStl(data: Buffer, buildVolume: BuildVolume): MeshReport {
  if (data.length === 0) {
    throw new StlFormatError('Die STL-Datei ist leer.');
  }

  if (isBinaryStl(data)) {
    const triangleCount = data.readUInt32LE(80);
    return analyzeBinaryStl(data, buildVolume, triangleCount);
  }

  return analyzeAsciiStl(data, buildVolume);
}
