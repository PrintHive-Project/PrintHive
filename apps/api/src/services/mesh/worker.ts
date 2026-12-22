import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { StlFormatError } from './errors';
import { analyzeStl } from './stl';
import type { WorkerInput, WorkerOutput } from './types';

function run({ filePath, buildVolume }: WorkerInput): WorkerOutput {
  try {
    return { ok: true, report: analyzeStl(readFileSync(filePath), buildVolume) };
  } catch (error) {
    return {
      ok: false,
      formatError: error instanceof StlFormatError,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

parentPort?.postMessage(run(workerData as WorkerInput));
