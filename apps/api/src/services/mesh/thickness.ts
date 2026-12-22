import { performance } from 'node:perf_hooks';
import type { TriangleMesh } from './mesh';
import type { Bounds } from './types';

export const MIN_WALL_MM = 0.8;
const MAX_SAMPLES = 2000;
const TIME_BUDGET_MS = 2000;
// Nur annaehernd gegenueberliegende Flaechen (15 Grad) sind eine Wand, spitze Keile nicht
const OPPOSITE_COS = -Math.cos((15 * Math.PI) / 180);
// Mehrere Treffer: mindestens 3 und mindestens 2 % der Stichprobe
const MIN_HITS = 3;
const MIN_HIT_SHARE = 0.02;

/**
 * Stichprobe: vom Schwerpunkt eines Dreiecks nach innen bis zur naechsten Flaeche.
 * Gesucht wird nur bis 0,8 mm. Das raeumliche Raster haelt die kurzen Strahlen,
 * danach werden alle Dreiecke einmal gegen die Strahlen in ihren Feldern getestet.
 * Nur fuer dichte Netze mit einheitlichen Normalen; inward = -1 bei umgestuelptem Netz.
 */
export function hasThinWalls(mesh: TriangleMesh, bounds: Bounds, inward: 1 | -1): boolean {
  const started = performance.now();
  const { positions, indices, triangleCount } = mesh;
  const reach = MIN_WALL_MM - 1e-4;

  const wanted = Math.min(triangleCount, MAX_SAMPLES);
  const origin = new Float64Array(wanted * 3);
  const direction = new Float64Array(wanted * 3);
  const source = new Uint32Array(wanted);
  const nearest = new Float64Array(wanted).fill(Infinity);
  const opposite = new Uint8Array(wanted);

  // Normale (Laenge 1, nach aussen) in out, false bei Flaeche 0
  const out = new Float64Array(3);
  const normalOf = (t: number): boolean => {
    const a = indices[t * 3] * 3;
    const b = indices[t * 3 + 1] * 3;
    const c = indices[t * 3 + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    const length = Math.hypot(x, y, z) * inward;
    if (length === 0) return false;
    out[0] = x / length;
    out[1] = y / length;
    out[2] = z / length;
    return true;
  };

  let samples = 0;
  for (let i = 0; i < wanted; i += 1) {
    const t = Math.floor((i * triangleCount) / wanted);
    if (!normalOf(t)) continue;
    for (let axis = 0; axis < 3; axis += 1) {
      origin[samples * 3 + axis] =
        (positions[indices[t * 3] * 3 + axis] +
          positions[indices[t * 3 + 1] * 3 + axis] +
          positions[indices[t * 3 + 2] * 3 + axis]) /
        3;
      direction[samples * 3 + axis] = -out[axis];
    }
    source[samples] = t;
    samples += 1;
  }

  // Raster: Felder mindestens so gross wie ein Strahl, hoechstens 65 je Achse
  const min = [bounds.minX, bounds.minY, bounds.minZ];
  const size = [bounds.maxX - min[0], bounds.maxY - min[1], bounds.maxZ - min[2]];
  const cell = Math.max(MIN_WALL_MM, Math.max(...size) / 64);
  const dims = size.map((s) => Math.floor(s / cell) + 1);
  const toCell = (value: number, axis: number): number =>
    Math.min(dims[axis] - 1, Math.max(0, Math.floor((value - min[axis]) / cell)));

  const range = new Int32Array(6);
  const setRange = (axis: number, a: number, b: number): void => {
    range[axis * 2] = toCell(Math.min(a, b), axis);
    range[axis * 2 + 1] = toCell(Math.max(a, b), axis);
  };
  const forEachCell = (visit: (index: number) => void): void => {
    for (let x = range[0]; x <= range[1]; x += 1) {
      for (let y = range[2]; y <= range[3]; y += 1) {
        for (let z = range[4]; z <= range[5]; z += 1) {
          visit((x * dims[1] + y) * dims[2] + z);
        }
      }
    }
  };
  const segmentRange = (s: number): void => {
    for (let axis = 0; axis < 3; axis += 1) {
      const start = origin[s * 3 + axis];
      setRange(axis, start, start + direction[s * 3 + axis] * reach);
    }
  };

  const cellCount = dims[0] * dims[1] * dims[2];
  const first = new Int32Array(cellCount + 1);
  for (let s = 0; s < samples; s += 1) {
    segmentRange(s);
    forEachCell((c) => {
      first[c + 1] += 1;
    });
  }
  for (let c = 0; c < cellCount; c += 1) first[c + 1] += first[c];
  const entries = new Int32Array(first[cellCount]);
  const filled = new Int32Array(cellCount);
  for (let s = 0; s < samples; s += 1) {
    segmentRange(s);
    forEachCell((c) => {
      entries[first[c] + filled[c]] = s;
      filled[c] += 1;
    });
  }

  // Moeller-Trumbore
  const intersect = (s: number, t: number): void => {
    if (source[s] === t) return;
    const a = indices[t * 3] * 3;
    const b = indices[t * 3 + 1] * 3;
    const c = indices[t * 3 + 2] * 3;
    const e1x = positions[b] - positions[a];
    const e1y = positions[b + 1] - positions[a + 1];
    const e1z = positions[b + 2] - positions[a + 2];
    const e2x = positions[c] - positions[a];
    const e2y = positions[c + 1] - positions[a + 1];
    const e2z = positions[c + 2] - positions[a + 2];
    const dx = direction[s * 3];
    const dy = direction[s * 3 + 1];
    const dz = direction[s * 3 + 2];
    const px = dy * e2z - dz * e2y;
    const py = dz * e2x - dx * e2z;
    const pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (det === 0) return;
    const tx = origin[s * 3] - positions[a];
    const ty = origin[s * 3 + 1] - positions[a + 1];
    const tz = origin[s * 3 + 2] - positions[a + 2];
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < -1e-9 || u > 1 + 1e-9) return;
    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < -1e-9 || u + v > 1 + 1e-9) return;
    const distance = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (distance <= 1e-6 || distance >= reach || distance >= nearest[s]) return;
    if (!normalOf(t)) return;
    nearest[s] = distance;
    const dot = -(out[0] * dx + out[1] * dy + out[2] * dz);
    opposite[s] = dot <= OPPOSITE_COS ? 1 : 0;
  };

  let current = 0;
  const testCell = (c: number): void => {
    for (let k = first[c]; k < first[c + 1]; k += 1) intersect(entries[k], current);
  };
  for (let t = 0; t < triangleCount; t += 1) {
    // Zeitbudget: lieber kein Hinweis als eine halbe Pruefung
    if ((t & 1023) === 0 && performance.now() - started > TIME_BUDGET_MS) return false;
    for (let axis = 0; axis < 3; axis += 1) {
      const a = positions[indices[t * 3] * 3 + axis];
      const b = positions[indices[t * 3 + 1] * 3 + axis];
      const c = positions[indices[t * 3 + 2] * 3 + axis];
      setRange(axis, Math.min(a, b, c), Math.max(a, b, c));
    }
    current = t;
    const covered =
      (range[1] - range[0] + 1) * (range[3] - range[2] + 1) * (range[5] - range[4] + 1);
    // Grosse Dreiecke: alle Strahlen direkt testen ist billiger
    if (covered > samples) {
      for (let s = 0; s < samples; s += 1) intersect(s, t);
    } else {
      forEachCell(testCell);
    }
  }

  let hits = 0;
  for (let s = 0; s < samples; s += 1) hits += opposite[s];
  return hits >= MIN_HITS && hits >= samples * MIN_HIT_SHARE;
}
