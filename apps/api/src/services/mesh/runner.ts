import { Worker } from 'node:worker_threads';
import type { WorkerOptions } from 'node:worker_threads';
import { join } from 'node:path';
import { MeshFormatError } from './errors';
import type { BuildVolume, MeshFormat, MeshReport, WorkerInput, WorkerOutput } from './types';

const MAX_WORKERS = 2;
// Eine Klasse lädt gleichzeitig hoch; höchstens 40 x 100 MB, unter der Plattenreserve
const MAX_WAITING = 40;
let activeWorkers = 0;
const waitQueue: Array<() => void> = [];

export class MeshBusyError extends Error {}

function acquireSlot(): Promise<void> {
  if (activeWorkers < MAX_WORKERS) {
    activeWorkers += 1;
    return Promise.resolve();
  }
  // Ohne Grenze stapeln sich Anfragen und Temp-Dateien
  if (waitQueue.length >= MAX_WAITING) {
    return Promise.reject(new MeshBusyError('Zu viele Prüfungen warten.'));
  }
  return new Promise<void>((resolve) => {
    waitQueue.push(resolve);
  });
}

function releaseSlot(): void {
  const next = waitQueue.shift();
  if (next !== undefined) {
    // Platz direkt weitergeben, activeWorkers bleibt unveraendert.
    next();
  } else {
    activeWorkers -= 1;
  }
}

function isWorkerOutput(value: unknown): value is WorkerOutput {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (record.ok === true) {
    return typeof record.report === 'object' && record.report !== null;
  }
  if (record.ok === false) {
    return (
      typeof record.formatError === 'boolean' &&
      typeof record.message === 'string'
    );
  }
  return false;
}

function createWorker(workerData: WorkerInput): Worker {
  const options: WorkerOptions = {
    workerData,
    resourceLimits: {
      maxOldGenerationSizeMb: 256,
      maxYoungGenerationSizeMb: 64,
    },
  };

  if (__filename.endsWith('.ts')) {
    // Unter tsx/vitest wird das TS-Modul per tsx-Loader im Worker geladen.
    const loaderPath = require.resolve('tsx/cjs');
    const workerPath = join(__dirname, 'worker.ts');
    const script =
      `require(${JSON.stringify(loaderPath)});` +
      `require(${JSON.stringify(workerPath)});`;
    return new Worker(script, { ...options, eval: true });
  }

  return new Worker(join(__dirname, 'worker.js'), options);
}

function runWorker(
  input: WorkerInput,
  timeoutMs: number,
): Promise<MeshReport> {
  return new Promise<MeshReport>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = createWorker(input);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    let output: WorkerOutput | null = null;
    let workerError: Error | null = null;
    let messageReceived = false;
    let timedOut = false;
    let timer: NodeJS.Timeout | null = null;

    const clearTimer = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    timer = setTimeout(() => {
      timedOut = true;
      void worker.terminate();
    }, timeoutMs);

    worker.on('message', (message: unknown) => {
      if (messageReceived) {
        return;
      }
      messageReceived = true;
      clearTimer();
      if (isWorkerOutput(message)) {
        output = message;
      }
      void worker.terminate();
    });

    worker.on('error', (error: unknown) => {
      if (workerError === null) {
        workerError = error instanceof Error ? error : new Error(String(error));
      }
    });

    worker.on('exit', (code: number) => {
      clearTimer();

      if (timedOut) {
        reject(new Error('Zeitüberschreitung bei der Modell-Prüfung.'));
        return;
      }

      if (output !== null) {
        if (output.ok) {
          resolve(output.report);
        } else if (output.formatError) {
          reject(new MeshFormatError(output.message));
        } else {
          reject(new Error(output.message));
        }
        return;
      }

      if (workerError !== null) {
        reject(workerError);
        return;
      }

      reject(new Error(`Worker ohne Ergebnis beendet (Exit-Code ${code}).`));
    });
  });
}

export async function analyzeMeshInWorker(
  filePath: string,
  format: MeshFormat,
  buildVolume: BuildVolume,
  timeoutMs = 60_000,
): Promise<MeshReport> {
  await acquireSlot();
  try {
    return await runWorker({ filePath, format, buildVolume }, timeoutMs);
  } finally {
    releaseSlot();
  }
}
