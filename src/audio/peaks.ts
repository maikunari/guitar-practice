/** Min/max pairs per fixed-size block of samples, used to draw the waveform at any zoom. */
export interface Peaks {
  /** Source frames per block. */
  blockSize: number;
  sampleRate: number;
  /** Interleaved [min, max] per block, mixed down to mono. */
  data: Float32Array;
  blocks: number;
}

export const PEAK_BLOCK_SIZE = 256;

export function computePeaks(channels: Float32Array[], sampleRate: number, blockSize = PEAK_BLOCK_SIZE): Peaks {
  const length = channels[0]?.length ?? 0;
  const blocks = Math.ceil(length / blockSize);
  const data = new Float32Array(blocks * 2);
  const scale = channels.length > 0 ? 1 / channels.length : 0;
  for (let b = 0; b < blocks; b++) {
    const from = b * blockSize;
    const to = Math.min(length, from + blockSize);
    let min = Infinity;
    let max = -Infinity;
    for (let i = from; i < to; i++) {
      let v = 0;
      for (const channel of channels) v += channel[i] ?? 0;
      v *= scale;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    data[b * 2] = min === Infinity ? 0 : min;
    data[b * 2 + 1] = max === -Infinity ? 0 : max;
  }
  return { blockSize, sampleRate, data, blocks };
}

/**
 * The min and max of the audio between two times, for one pixel column.
 * Returns [0, 0] outside the audio.
 */
export function peakRange(peaks: Peaks, fromSec: number, toSec: number): [number, number] {
  const perSec = peaks.sampleRate / peaks.blockSize;
  const first = Math.max(0, Math.floor(fromSec * perSec));
  const last = Math.min(peaks.blocks - 1, Math.max(first, Math.ceil(toSec * perSec) - 1));
  if (first > last || peaks.blocks === 0) return [0, 0];
  let min = Infinity;
  let max = -Infinity;
  for (let b = first; b <= last; b++) {
    const lo = peaks.data[b * 2] ?? 0;
    const hi = peaks.data[b * 2 + 1] ?? 0;
    if (lo < min) min = lo;
    if (hi > max) max = hi;
  }
  return [min, max];
}

/** Largest absolute sample value, used to scale quiet recordings to fill the view. */
export function peakLevel(peaks: Peaks): number {
  let level = 0;
  for (const v of peaks.data) {
    const a = Math.abs(v);
    if (a > level) level = a;
  }
  return level;
}
