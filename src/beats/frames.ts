/**
 * Everything around the beat model that is plain arithmetic: cutting a long
 * spectrogram into the 30-second pieces the model takes, stitching the
 * per-frame answers back together, and turning them into beat times.
 * Mirrors the reference implementation (CPJKU/beat_this, "minimal" postprocessing).
 */
import type { BeatAnalysis } from './grid';
import { FRAME_RATE, MEL_BINS, type Spectrogram } from './mel';

export const CHUNK_FRAMES = 1500;
/** Frames at each edge of a chunk whose predictions are thrown away. */
export const BORDER_FRAMES = 6;

export interface Chunk {
  /** Frame in the piece where this chunk starts; negative for the padded first chunk. */
  start: number;
  /** Row-major frames x MEL_BINS, zero padded at the edges of the piece. */
  data: Float32Array;
  frames: number;
}

export function chunkStarts(totalFrames: number): number[] {
  const step = CHUNK_FRAMES - 2 * BORDER_FRAMES;
  const starts: number[] = [];
  for (let s = -BORDER_FRAMES; s < totalFrames - BORDER_FRAMES; s += step) starts.push(s);
  // The last chunk is moved back so it ends with the piece instead of being short.
  if (totalFrames > step && starts.length > 0) starts[starts.length - 1] = totalFrames - (CHUNK_FRAMES - BORDER_FRAMES);
  return starts;
}

export function splitIntoChunks(spect: Spectrogram): Chunk[] {
  return chunkStarts(spect.frames).map((start) => {
    const from = Math.max(start, 0);
    const to = Math.min(start + CHUNK_FRAMES, spect.frames);
    const left = Math.max(0, -start);
    const right = Math.max(0, Math.min(BORDER_FRAMES, start + CHUNK_FRAMES - spect.frames));
    const frames = left + (to - from) + right;
    const data = new Float32Array(frames * MEL_BINS);
    data.set(spect.data.subarray(from * MEL_BINS, to * MEL_BINS), left * MEL_BINS);
    return { start, data, frames };
  });
}

/** Stitches per-chunk predictions into one per-frame array; where chunks overlap the earlier one wins. */
export function stitch(predictions: { start: number; values: Float32Array }[], totalFrames: number): Float32Array {
  const piece = new Float32Array(totalFrames).fill(-1000);
  for (let c = predictions.length - 1; c >= 0; c--) {
    const prediction = predictions[c];
    if (!prediction) continue;
    const inner = prediction.values.subarray(BORDER_FRAMES, prediction.values.length - BORDER_FRAMES);
    for (let i = 0; i < inner.length; i++) {
      const frame = prediction.start + BORDER_FRAMES + i;
      if (frame >= 0 && frame < totalFrames) piece[frame] = inner[i] ?? -1000;
    }
  }
  return piece;
}

/** Frames that are the largest within 3 frames either side and more likely than not a beat. */
export function pickPeaks(logits: Float32Array): number[] {
  const raw: number[] = [];
  for (let i = 0; i < logits.length; i++) {
    const value = logits[i] ?? -1000;
    if (value <= 0) continue;
    let isMax = true;
    for (let j = Math.max(0, i - 3); j <= Math.min(logits.length - 1, i + 3); j++) {
      if ((logits[j] ?? -1000) > value) {
        isMax = false;
        break;
      }
    }
    if (isMax) raw.push(i);
  }
  // Neighbouring frames with the same value count as one peak at their mean.
  const peaks: number[] = [];
  let mean = raw[0];
  let count = 1;
  for (let i = 1; i < raw.length; i++) {
    const frame = raw[i] ?? 0;
    if (mean !== undefined && frame - mean <= 1) {
      count += 1;
      mean += (frame - mean) / count;
    } else {
      if (mean !== undefined) peaks.push(mean);
      mean = frame;
      count = 1;
    }
  }
  if (mean !== undefined) peaks.push(mean);
  return peaks;
}

export function framesToBeats(beatLogits: Float32Array, downbeatLogits: Float32Array): BeatAnalysis {
  const beats = pickPeaks(beatLogits).map((frame) => frame / FRAME_RATE);
  const downbeats = new Set<number>();
  if (beats.length > 0) {
    for (const frame of pickPeaks(downbeatLogits)) {
      const time = frame / FRAME_RATE;
      // A downbeat is always one of the beats: move it to the nearest.
      let nearest = beats[0] ?? 0;
      for (const beat of beats) if (Math.abs(beat - time) < Math.abs(nearest - time)) nearest = beat;
      downbeats.add(nearest);
    }
  }
  return { beats, downbeats: [...downbeats].sort((a, b) => a - b) };
}
