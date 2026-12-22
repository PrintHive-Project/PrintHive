import { MeshFormatError } from './errors';
import { MeshBuilder, checkCoordinate, type TriangleMesh } from './mesh';

const LF = 10;
const CR = 13;
const BACKSLASH = 92;
const HASH = 35;

interface Cursor {
  pos: number;
}

// Laenge der Zeilenfortsetzung ("\" direkt vor dem Zeilenende) ab pos, sonst 0
function continuation(data: Buffer, pos: number): number {
  if (data[pos] !== BACKSLASH) return 0;
  if (data[pos + 1] === LF) return 2;
  if (data[pos + 1] === CR) return data[pos + 2] === LF ? 3 : 2;
  return 0;
}

function isBlank(byte: number): boolean {
  return byte === 32 || byte === 9 || byte === 11 || byte === 12 || byte === 0;
}

// Naechstes Wort der logischen Zeile, null am Zeilenende oder bei einem Kommentar
function nextWord(data: Buffer, cursor: Cursor): string | null {
  while (cursor.pos < data.length) {
    const skip = continuation(data, cursor.pos);
    if (skip > 0) cursor.pos += skip;
    else if (isBlank(data[cursor.pos])) cursor.pos += 1;
    else break;
  }
  const start = cursor.pos;
  const first = data[start];
  if (start >= data.length || first === LF || first === CR || first === HASH) return null;
  while (cursor.pos < data.length) {
    const byte = data[cursor.pos];
    if (byte === LF || byte === CR || isBlank(byte) || continuation(data, cursor.pos) > 0) break;
    cursor.pos += 1;
  }
  return data.toString('latin1', start, cursor.pos);
}

// Rest der logischen Zeile samt Zeilenende ueberspringen
function skipLine(data: Buffer, cursor: Cursor): void {
  while (cursor.pos < data.length) {
    const skip = continuation(data, cursor.pos);
    if (skip > 0) {
      cursor.pos += skip;
      continue;
    }
    const byte = data[cursor.pos];
    cursor.pos += 1;
    if (byte === LF || byte === CR) return;
  }
}

export function parseObj(data: Buffer): TriangleMesh {
  const builder = new MeshBuilder();
  // Punkte der Datei; ins Netz kommen nur die, die eine Flaeche benutzt
  let points = new Float64Array(3 * 1024);
  let pointCount = 0;
  let welded = new Int32Array(1024); // Netznummer + 1, 0 = noch nicht benutzt

  const corner = (word: string): number => {
    const slash = word.indexOf('/');
    const text = slash < 0 ? word : word.slice(0, slash);
    const value = /^-?\d+$/.test(text) ? Number(text) : 0;
    const index = value < 0 ? pointCount + value : value - 1;
    if (value === 0 || index < 0 || index >= pointCount) {
      throw new MeshFormatError('Die OBJ-Datei enthält einen ungültigen Punktverweis.');
    }
    if (welded[index] === 0) {
      welded[index] =
        builder.addVertex(points[index * 3], points[index * 3 + 1], points[index * 3 + 2]) + 1;
    }
    return welded[index] - 1;
  };

  // UTF-8-BOM ueberspringen
  const hasBom = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
  const cursor: Cursor = { pos: hasBom ? 3 : 0 };

  while (cursor.pos < data.length) {
    const keyword = nextWord(data, cursor);
    if (keyword === 'v') {
      if (pointCount === welded.length) {
        const morePoints = new Float64Array(points.length * 2);
        morePoints.set(points);
        points = morePoints;
        const moreWelded = new Int32Array(welded.length * 2);
        moreWelded.set(welded);
        welded = moreWelded;
      }
      for (let axis = 0; axis < 3; axis += 1) {
        const word = nextWord(data, cursor);
        points[pointCount * 3 + axis] = checkCoordinate(word === null ? NaN : Number(word));
      }
      pointCount += 1;
    } else if (keyword === 'f') {
      // Vielecke als Faecher um den ersten Punkt
      let first = -1;
      let previous = -1;
      let corners = 0;
      for (let word = nextWord(data, cursor); word !== null; word = nextWord(data, cursor)) {
        const id = corner(word);
        corners += 1;
        if (corners === 1) first = id;
        else if (corners > 2) builder.addTriangle(first, previous, id);
        previous = id;
      }
      if (corners < 3) {
        throw new MeshFormatError('Die OBJ-Datei enthält eine Fläche mit weniger als 3 Punkten.');
      }
    }
    skipLine(data, cursor);
  }

  return builder.build();
}
