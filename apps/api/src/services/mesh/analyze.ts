import { MeshFormatError } from './errors';
import { weldToGrid, type TriangleMesh } from './mesh';
import { parseObj } from './obj';
import { parseStl } from './stl';
import { MIN_WALL_MM, hasThinWalls } from './thickness';
import { analyzeTopology } from './topology';
import type { Bounds, BuildVolume, MeshFormat, MeshReport } from './types';

const GRID_MM = 0.001;
// Ohne Volumen: mittlere Dicke (2 x Volumen / Oberflaeche) unter einem Millionstel der
// groessten Ausdehnung. Das ist rund das 16-fache der float32-Rundung im STL; bei
// 220 mm sind es 0,0002 mm, also weit unter jeder druckbaren Wand.
const FLAT_RATIO = 1e-6;

function roundToFourDecimals(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function boundsOf(mesh: TriangleMesh): Bounds {
  const bounds: Bounds = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity,
  };
  for (let i = 0; i < mesh.vertexCount * 3; i += 3) {
    bounds.minX = Math.min(bounds.minX, mesh.positions[i]);
    bounds.maxX = Math.max(bounds.maxX, mesh.positions[i]);
    bounds.minY = Math.min(bounds.minY, mesh.positions[i + 1]);
    bounds.maxY = Math.max(bounds.maxY, mesh.positions[i + 1]);
    bounds.minZ = Math.min(bounds.minZ, mesh.positions[i + 2]);
    bounds.maxZ = Math.max(bounds.maxZ, mesh.positions[i + 2]);
  }
  return bounds;
}

// Tetraedersumme relativ zur Mitte des Modells, gegen Rundungsfehler (mm3), dazu die Oberflaeche
function measure(mesh: TriangleMesh, bounds: Bounds): { volume: number; area: number } {
  const { positions: p, indices } = mesh;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  let sum = 0;
  let area = 0;
  for (let i = 0; i < mesh.triangleCount * 3; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const ax = p[a] - cx;
    const ay = p[a + 1] - cy;
    const az = p[a + 2] - cz;
    const bx = p[b] - cx;
    const by = p[b + 1] - cy;
    const bz = p[b + 2] - cz;
    const dx = p[c] - cx;
    const dy = p[c + 1] - cy;
    const dz = p[c + 2] - cz;
    sum += ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx);
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = dx - ax;
    const vy = dy - ay;
    const vz = dz - az;
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return { volume: sum / 6, area };
}

// Alle Punkte in der Ebene des groessten Dreiecks
function isFlat(mesh: TriangleMesh, limit: number): boolean {
  const { positions: p, indices } = mesh;
  let normal = [0, 0, 0];
  let base = 0;
  let largest = 0;
  for (let i = 0; i < mesh.triangleCount * 3; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(n[0], n[1], n[2]);
    if (length > largest) {
      largest = length;
      base = a;
      normal = n.map((value) => value / length);
    }
  }
  for (let i = 0; i < mesh.vertexCount * 3; i += 3) {
    const distance =
      (p[i] - p[base]) * normal[0] +
      (p[i + 1] - p[base + 1]) * normal[1] +
      (p[i + 2] - p[base + 2]) * normal[2];
    if (Math.abs(distance) > limit) return false;
  }
  return true;
}

function formatMm(values: number[]): string {
  return values.map((value) => String(value).replace('.', ',')).join(' x ');
}

export function analyzeTriangles(input: TriangleMesh, buildVolume: BuildVolume): MeshReport {
  let mesh = input;
  let topology = analyzeTopology(mesh);
  if (!topology.isWatertight) {
    const snapped = weldToGrid(input, GRID_MM);
    const retry = analyzeTopology(snapped);
    if (retry.isWatertight) {
      mesh = snapped;
      topology = retry;
    }
  }

  const bounds = boundsOf(mesh);
  // Erst runden, damit Float-Rauschen nicht über den Bauraum entscheidet
  const boundingBox = {
    x: roundToFourDecimals(bounds.maxX - bounds.minX),
    y: roundToFourDecimals(bounds.maxY - bounds.minY),
    z: roundToFourDecimals(bounds.maxZ - bounds.minZ),
  };
  const size = [boundingBox.x, boundingBox.y, boundingBox.z];
  const volume = [buildVolume.x, buildVolume.y, buildVolume.z];
  const asLoaded = size.every((value, axis) => value <= volume[axis]);
  // Irgendeine achsparallele Lage: sortierte Masse vergleichen
  const sortedVolume = [...volume].sort((a, b) => a - b);
  const fitsBuildVolume = [...size]
    .sort((a, b) => a - b)
    .every((value, axis) => value <= sortedVolume[axis]);

  const { isWatertight, isOriented, degenerateCount, defectCount } = topology;
  const measured = isWatertight ? measure(mesh, bounds) : null;
  const signed = measured?.volume ?? null;
  // Bei uneinheitlichen Normalen sagt die Summe nichts (halb gedrehter Wuerfel ergibt 0),
  // dann zaehlt nur, ob das Netz ganz in einer Ebene liegt
  const flatLimit = Math.max(...size) * FLAT_RATIO;
  const hasNoVolume =
    measured !== null &&
    (isOriented
      ? 2 * Math.abs(measured.volume) <= measured.area * flatLimit
      : isFlat(mesh, flatLimit));

  // Gruende fuer FAILED stehen zuerst
  const warnings: string[] = [];
  if (!isWatertight) {
    warnings.push(
      defectCount > 0
        ? `Das Modell ist nicht dicht: ${defectCount} Kanten sind offen oder mehrfach belegt.`
        : 'Das Modell ist nicht dicht: Es enthält keine gültigen Flächen.',
    );
  }
  if (!fitsBuildVolume) {
    warnings.push(
      `Das Modell ist zu groß für den Bauraum (${formatMm(volume)} mm): ${formatMm(size)} mm.`,
    );
  } else if (!asLoaded) {
    warnings.push('Das Modell passt nur gedreht in den Bauraum.');
  }
  if (hasNoVolume) {
    warnings.push('Das Modell hat kein Volumen.');
  }
  if (degenerateCount > 0) {
    warnings.push(`Entartete Dreiecke übersprungen: ${degenerateCount}.`);
  }
  if (!isOriented) {
    warnings.push('Die Flächennormalen sind uneinheitlich ausgerichtet.');
  } else if (!hasNoVolume && signed !== null && signed < 0) {
    warnings.push('Alle Flächennormalen zeigen nach innen (Modell ist umgestülpt).');
  }
  if (
    signed !== null &&
    isOriented &&
    !hasNoVolume &&
    hasThinWalls(mesh, bounds, signed < 0 ? -1 : 1)
  ) {
    warnings.push(
      `Wandstärke stellenweise unter ${String(MIN_WALL_MM).replace('.', ',')} mm.`,
    );
  }

  return {
    checkStatus: isWatertight && fitsBuildVolume && !hasNoVolume ? 'PASSED' : 'FAILED',
    isWatertight,
    fitsBuildVolume,
    vertexCount: mesh.vertexCount,
    triangleCount: mesh.triangleCount,
    volumeCm3: signed === null ? null : Math.abs(signed) / 1000,
    boundingBox,
    warnings,
    defectEdges: topology.defectEdges,
  };
}

export function analyzeMesh(data: Buffer, format: MeshFormat, buildVolume: BuildVolume): MeshReport {
  if (data.length === 0) {
    throw new MeshFormatError('Die Datei ist leer.');
  }
  return analyzeTriangles(format === 'obj' ? parseObj(data) : parseStl(data), buildVolume);
}
