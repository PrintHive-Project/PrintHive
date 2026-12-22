// Strukturell gleich zu MeshAnalysisResult aus shared-types
export interface MeshReport {
  checkStatus: 'PENDING' | 'PASSED' | 'FAILED';
  isWatertight: boolean | null;
  fitsBuildVolume: boolean | null;
  vertexCount: number | null;
  triangleCount: number | null;
  volumeCm3: number | null;
  boundingBox: { x: number; y: number; z: number } | null;
  warnings: string[];
  defectEdges: number[][];
}

export type MeshFormat = 'stl' | 'obj';

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface BuildVolume {
  x: number; // mm
  y: number; // mm
  z: number; // mm
}

// Nachrichten zwischen Hauptthread und Worker
export interface WorkerInput {
  filePath: string;
  format: MeshFormat;
  buildVolume: BuildVolume;
}

export type WorkerOutput =
  | { ok: true; report: MeshReport }
  | { ok: false; formatError: boolean; message: string };
