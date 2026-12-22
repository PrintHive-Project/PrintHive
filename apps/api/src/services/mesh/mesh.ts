import { MeshFormatError } from './errors';

// Groesser ist kein Modell mehr, und so bleiben Rundung und Volumen sicher
const MAX_COORDINATE = 1e9;
// 100 MB binaeres STL sind rund 2,1 Mio. Dreiecke; Vielecke im OBJ koennten viel mehr erzeugen
const MAX_TRIANGLES = 4_000_000;

/** Gemeinsames Dreiecksnetz fuer alle Formate. */
export interface TriangleMesh {
  positions: Float64Array; // x,y,z je Punkt, gleiche Punkte zusammengefuehrt
  vertexCount: number;
  indices: Uint32Array; // 3 Punktnummern je Dreieck
  triangleCount: number;
}

const floatView = new Float64Array(3);
const intView = new Int32Array(floatView.buffer);

function hashPoint(x: number, y: number, z: number): number {
  floatView[0] = x;
  floatView[1] = y;
  floatView[2] = z;
  let hash = 0;
  for (let i = 0; i < 6; i += 1) {
    hash = Math.imul(hash ^ intView[i], 0x9e3779b1);
    hash ^= hash >>> 15;
  }
  return hash >>> 0;
}

// Hashtabelle mit offener Adressierung: exakt gleiche Punkte bekommen dieselbe Nummer
class PointTable {
  points = new Float64Array(3 * 1024);
  count = 0;
  private slots = new Int32Array(2048); // Punktnummer + 1, 0 = frei

  add(x: number, y: number, z: number): number {
    const mask = this.slots.length - 1;
    let slot = hashPoint(x, y, z) & mask;
    for (;;) {
      const id = this.slots[slot] - 1;
      if (id < 0) break;
      const p = this.points;
      if (p[id * 3] === x && p[id * 3 + 1] === y && p[id * 3 + 2] === z) return id;
      slot = (slot + 1) & mask;
    }
    const id = this.count;
    if (id * 3 === this.points.length) {
      const grown = new Float64Array(this.points.length * 2);
      grown.set(this.points);
      this.points = grown;
    }
    this.points[id * 3] = x;
    this.points[id * 3 + 1] = y;
    this.points[id * 3 + 2] = z;
    this.slots[slot] = id + 1;
    this.count += 1;
    if (this.count * 2 > this.slots.length) this.grow();
    return id;
  }

  private grow(): void {
    this.slots = new Int32Array(this.slots.length * 2);
    const mask = this.slots.length - 1;
    for (let id = 0; id < this.count; id += 1) {
      const p = this.points;
      let slot = hashPoint(p[id * 3], p[id * 3 + 1], p[id * 3 + 2]) & mask;
      while (this.slots[slot] !== 0) slot = (slot + 1) & mask;
      this.slots[slot] = id + 1;
    }
  }
}

export function checkCoordinate(value: number): number {
  // Erfasst auch NaN und Unendlich
  if (!(Math.abs(value) <= MAX_COORDINATE)) {
    throw new MeshFormatError('Die Datei enthält eine ungültige Koordinate.');
  }
  return value + 0; // -0 wird zu 0
}

export class MeshBuilder {
  private readonly table = new PointTable();
  private indices = new Uint32Array(3 * 1024);
  private triangleCount = 0;

  addVertex(x: number, y: number, z: number): number {
    return this.table.add(checkCoordinate(x), checkCoordinate(y), checkCoordinate(z));
  }

  addTriangle(a: number, b: number, c: number): void {
    if (this.triangleCount === MAX_TRIANGLES) {
      throw new MeshFormatError('Das Modell hat zu viele Dreiecke.');
    }
    const offset = this.triangleCount * 3;
    if (offset === this.indices.length) {
      const grown = new Uint32Array(this.indices.length * 2);
      grown.set(this.indices);
      this.indices = grown;
    }
    this.indices[offset] = a;
    this.indices[offset + 1] = b;
    this.indices[offset + 2] = c;
    this.triangleCount += 1;
  }

  build(): TriangleMesh {
    if (this.triangleCount === 0) {
      throw new MeshFormatError('Die Datei enthält keine Dreiecke.');
    }
    return {
      positions: this.table.points,
      vertexCount: this.table.count,
      indices: this.indices.subarray(0, this.triangleCount * 3),
      triangleCount: this.triangleCount,
    };
  }
}

// Zweiter Versuch: Punkte zusammenfuehren, die im selben Rasterfeld liegen
export function weldToGrid(mesh: TriangleMesh, step: number): TriangleMesh {
  const table = new PointTable();
  const map = new Uint32Array(mesh.vertexCount);
  const positions = new Float64Array(mesh.vertexCount * 3);
  for (let id = 0; id < mesh.vertexCount; id += 1) {
    const x = mesh.positions[id * 3];
    const y = mesh.positions[id * 3 + 1];
    const z = mesh.positions[id * 3 + 2];
    const before = table.count;
    const target = table.add(
      Math.round(x / step) + 0,
      Math.round(y / step) + 0,
      Math.round(z / step) + 0,
    );
    map[id] = target;
    if (table.count > before) {
      positions[target * 3] = x;
      positions[target * 3 + 1] = y;
      positions[target * 3 + 2] = z;
    }
  }
  const indices = mesh.indices.map((index) => map[index]);
  return { positions, vertexCount: table.count, indices, triangleCount: mesh.triangleCount };
}
