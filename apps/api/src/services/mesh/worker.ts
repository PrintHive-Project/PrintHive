import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { MeshFormatError } from './errors';
import { analyzeMesh } from './analyze';
import type { WorkerInput, WorkerOutput } from './types';

function run({ filePath, format, buildVolume }: WorkerInput): WorkerOutput {
  try {
    return { ok: true, report: analyzeMesh(readFileSync(filePath), format, buildVolume) };
  } catch (error) {
    return {
      ok: false,
      formatError: error instanceof MeshFormatError,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

parentPort?.postMessage(run(workerData as WorkerInput));
