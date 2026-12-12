/** Main-thread side of the beat worker: one worker, one promise per analysis. */
import type { FromBeatWorker, ToBeatWorker } from './beatProtocol';
import type { BeatAnalysis } from './grid';

interface Pending {
  resolve: (analysis: BeatAnalysis) => void;
  reject: (error: Error) => void;
  onProgress: (fraction: number) => void;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function failAll(message: string) {
  for (const job of pending.values()) job.reject(new Error(message));
  pending.clear();
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL('./beat.worker.ts', import.meta.url), { type: 'module' });
  created.onmessage = (event: MessageEvent<FromBeatWorker>) => {
    const message = event.data;
    const job = pending.get(message.id);
    if (!job) return;
    if (message.type === 'progress') return job.onProgress(message.fraction);
    pending.delete(message.id);
    if (message.type === 'done') job.resolve(message.analysis);
    else job.reject(new Error(message.message));
  };
  created.onerror = (event) => failAll(event.message || 'The beat tracker stopped working');
  worker = created;
  return created;
}

/** Takes ownership of `mono` (it is moved to the worker). */
export function findBeats(mono: Float32Array, sampleRate: number, onProgress: (fraction: number) => void): Promise<BeatAnalysis> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onProgress });
    const message: ToBeatWorker = { type: 'analyze', id, mono, sampleRate };
    getWorker().postMessage(message, [mono.buffer]);
  });
}
