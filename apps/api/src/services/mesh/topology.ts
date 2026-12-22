import type { TriangleMesh } from './mesh';

const MAX_DEFECT_EDGES = 500;

export interface Topology {
  isWatertight: boolean; // jede Kante gehoert zu genau 2 Dreiecken
  isOriented: boolean; // Nachbarn benutzen ihre Kante gegenlaeufig
  degenerateCount: number;
  defectCount: number;
  defectEdges: number[][]; // [x1,y1,z1,x2,y2,z2]
}

function roundToFourDecimals(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function analyzeTopology(mesh: TriangleMesh): Topology {
  const { indices, positions, triangleCount } = mesh;
  // Hashtabelle ueber alle Kanten (kleinere Punktnummer zuerst), Auslastung hoechstens 2/3
  let capacity = 16;
  while (capacity < triangleCount * 4.5) capacity *= 2;
  const mask = capacity - 1;
  const low = new Uint32Array(capacity);
  const high = new Uint32Array(capacity);
  const uses = new Uint32Array(capacity); // 0 = frei
  const balance = new Int32Array(capacity); // Richtung: +1 oder -1 je Benutzung

  function addEdge(from: number, to: number): void {
    const a = from < to ? from : to;
    const b = from < to ? to : from;
    let hash = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77);
    hash ^= hash >>> 16;
    let slot = hash & mask;
    while (uses[slot] !== 0 && (low[slot] !== a || high[slot] !== b)) {
      slot = (slot + 1) & mask;
    }
    low[slot] = a;
    high[slot] = b;
    uses[slot] += 1;
    balance[slot] += from === a ? 1 : -1;
  }

  let degenerateCount = 0;
  for (let i = 0; i < triangleCount * 3; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    if (a === b || b === c || a === c) {
      degenerateCount += 1;
      continue;
    }
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
  }

  let isOriented = true;
  let defectCount = 0;
  const defectEdges: number[][] = [];
  for (let slot = 0; slot < capacity; slot += 1) {
    if (uses[slot] === 0) continue;
    if (uses[slot] === 2) {
      if (balance[slot] !== 0) isOriented = false;
      continue;
    }
    defectCount += 1;
    if (defectEdges.length < MAX_DEFECT_EDGES) {
      const edge: number[] = [];
      for (const id of [low[slot], high[slot]]) {
        for (let axis = 0; axis < 3; axis += 1) {
          edge.push(roundToFourDecimals(positions[id * 3 + axis]));
        }
      }
      defectEdges.push(edge);
    }
  }

  return {
    // Nur entartete Dreiecke sind kein dichter Koerper
    isWatertight: defectCount === 0 && degenerateCount < triangleCount,
    isOriented,
    degenerateCount,
    defectCount,
    defectEdges,
  };
}
