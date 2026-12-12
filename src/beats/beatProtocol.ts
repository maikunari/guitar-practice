import type { BeatAnalysis } from './grid';

export type ToBeatWorker = { type: 'analyze'; id: number; mono: Float32Array; sampleRate: number };

export type FromBeatWorker =
  | { type: 'progress'; id: number; fraction: number }
  | { type: 'done'; id: number; analysis: BeatAnalysis }
  | { type: 'failed'; id: number; message: string };
