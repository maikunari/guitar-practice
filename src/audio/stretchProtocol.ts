/** Messages between the playback engine (main thread) and the time-stretch worker. */
import type { PathEnd, PathSpec } from './path';

/** "finer" is Rubber Band's R3 engine; "faster" is R2, used when a device cannot keep up. */
export type StretchQuality = 'finer' | 'faster';

export type ToStretchWorker =
  | { type: 'load'; channels: Float32Array[]; sampleRate: number }
  | { type: 'start'; generation: number; spec: PathSpec; speed: number; quality: StretchQuality }
  /** Produce output until `upTo` output frames exist for this generation. */
  | { type: 'pull'; generation: number; upTo: number }
  | { type: 'stop' };

export type FromStretchWorker =
  | { type: 'ready' }
  | { type: 'chunk'; generation: number; outStart: number; frames: number; channels: Float32Array[] }
  /** No more audio will follow: the route ended after `totalOut` output frames. */
  | { type: 'end'; generation: number; totalOut: number; reason: PathEnd }
  /** Sent regularly while a generation is active; the engine uses it as its clock. */
  | { type: 'tick' }
  | { type: 'error'; message: string };
