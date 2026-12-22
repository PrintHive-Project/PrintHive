import { MeshFormatError } from './errors';
import { weldToGrid, type TriangleMesh } from './mesh';
import { parseObj } from './obj';
import { parseStl } from './stl';
import { MIN_WALL_MM, hasThinWalls } from './thickness';
import { analyzeTopology } from './topology';
import type { Bounds, BuildVolume, MeshFormat, MeshReport } from './types';

const GRID_MM = 0.001;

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

// Tetraedersumme relativ zur Mitte des Modells, gegen Rundungsfehler; Ergebnis in mm3
function signedVolume(mesh: TriangleMesh, bounds: Bounds): number {
  const { positions: p, indices } = mesh;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  let sum = 0;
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
  }
  return sum / 6;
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
  const signed = isWatertight ? signedVolume(mesh, bounds) : null;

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
  if (degenerateCount > 0) {
    warnings.push(`Entartete Dreiecke übersprungen: ${degenerateCount}.`);
  }
  if (!isOriented) {
    warnings.push('Die Flächennormalen sind uneinheitlich ausgerichtet.');
  } else if (signed !== null && signed < 0) {
    warnings.push('Alle Flächennormalen zeigen nach innen (Modell ist umgestülpt).');
  }
  if (
    signed !== null &&
    isOriented &&
    hasThinWalls(mesh, bounds, signed < 0 ? -1 : 1)
  ) {
    warnings.push(
      `Wandstärke stellenweise unter ${String(MIN_WALL_MM).replace('.', ',')} mm.`,
    );
  }

  return {
    checkStatus: isWatertight && fitsBuildVolume ? 'PASSED' : 'FAILED',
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
