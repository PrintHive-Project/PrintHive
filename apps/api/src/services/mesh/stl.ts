import { MeshFormatError } from './errors';
import { MeshBuilder, type TriangleMesh } from './mesh';

interface Cursor {
  pos: number;
}

interface Word {
  start: number;
  end: number;
}

// Binäres STL: Die Größe ist eindeutig, daher zuerst prüfen.
function isBinaryStl(data: Buffer): boolean {
  if (data.length < 84) {
    return false;
  }
  const triangleCount = data.readUInt32LE(80);
  return 84 + 50 * triangleCount === data.length;
}

function parseBinaryStl(data: Buffer): TriangleMesh {
  const builder = new MeshBuilder();
  const triangleCount = data.readUInt32LE(80);
  const ids = [0, 0, 0];

  for (let i = 0; i < triangleCount; i += 1) {
    // 12 Byte Normale überspringen, danach 3 Eckpunkte mit je 3 float32.
    const vertexBase = 84 + i * 50 + 12;
    for (let v = 0; v < 3; v += 1) {
      const offset = vertexBase + v * 12;
      ids[v] = builder.addVertex(
        data.readFloatLE(offset),
        data.readFloatLE(offset + 4),
        data.readFloatLE(offset + 8),
      );
    }
    builder.addTriangle(ids[0], ids[1], ids[2]);
  }

  return builder.build();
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
    throw new MeshFormatError(message);
  }
}

function readFiniteNumber(data: Buffer, cursor: Cursor): number {
  const word = readWord(data, cursor);
  if (word === null) {
    throw new MeshFormatError('Die STL-Datei enthält eine unvollständige Koordinate.');
  }
  // Nur das jeweilige Wort umwandeln, nie die ganze Datei.
  const value = Number(data.toString('latin1', word.start, word.end));
  if (!Number.isFinite(value)) {
    throw new MeshFormatError('Die STL-Datei enthält eine ungültige Koordinate.');
  }
  return value;
}

// Name hinter "solid"/"endsolid" ueberspringen. Steht alles in einer Zeile,
// endet der Name vor dem naechsten Schluesselwort.
function skipName(data: Buffer, cursor: Cursor, next: (word: Word, after: Cursor) => boolean): void {
  const length = data.length;
  for (;;) {
    while (cursor.pos < length && isSeparator(data[cursor.pos])) {
      if (data[cursor.pos] === 10 || data[cursor.pos] === 13) return;
      cursor.pos += 1;
    }
    if (cursor.pos >= length) return;
    const after: Cursor = { pos: cursor.pos };
    const word = readWord(data, after);
    if (word === null || next(word, after)) return;
    cursor.pos = after.pos;
  }
}

function parseAsciiStl(data: Buffer): TriangleMesh {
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

  const builder = new MeshBuilder();
  const ids = [0, 0, 0];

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
    skipName(data, cursor, (word, after) => {
      if (matchesKeyword(data, word, 'endsolid')) return true;
      if (!matchesKeyword(data, word, 'facet')) return false;
      const second = readWord(data, { pos: after.pos });
      return second !== null && matchesKeyword(data, second, 'normal');
    });

    for (;;) {
      const word = readWord(data, cursor);
      if (word === null) {
        throw new MeshFormatError('Ungültiges ASCII-STL: "endsolid" fehlt.');
      }

      if (matchesKeyword(data, word, 'endsolid')) {
        skipName(data, cursor, (name) => matchesKeyword(data, name, 'solid'));
        break;
      }

      if (!matchesKeyword(data, word, 'facet')) {
        throw new MeshFormatError(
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
          throw new MeshFormatError(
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
        ids[v] = builder.addVertex(x, y, z);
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

      builder.addTriangle(ids[0], ids[1], ids[2]);
    }
  }

  return builder.build();
}

export function parseStl(data: Buffer): TriangleMesh {
  return isBinaryStl(data) ? parseBinaryStl(data) : parseAsciiStl(data);
}
