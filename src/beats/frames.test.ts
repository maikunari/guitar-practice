import { describe, expect, it } from 'vitest';
import { BORDER_FRAMES, CHUNK_FRAMES, chunkStarts, framesToBeats, pickPeaks, splitIntoChunks, stitch } from './frames';
import { MEL_BINS } from './mel';

function logits(length: number, peaks: Record<number, number>): Float32Array {
  const values = new Float32Array(length).fill(-5);
  for (const [frame, value] of Object.entries(peaks)) values[Number(frame)] = value;
  return values;
}

describe('chunkStarts', () => {
  it('uses one padded chunk for a piece shorter than a chunk', () => {
    expect(chunkStarts(1000)).toEqual([-6]);
  });

  it('overlaps chunks by the border and ends the last one with the piece', () => {
    expect(chunkStarts(4000)).toEqual([-6, 1482, 4000 - (CHUNK_FRAMES - BORDER_FRAMES)]);
  });
});

describe('splitIntoChunks', () => {
  it('pads the edges of the piece with silence', () => {
    const frames = 100;
    const data = new Float32Array(frames * MEL_BINS).fill(1);
    const [chunk] = splitIntoChunks({ data, frames });
    expect(chunk?.frames).toBe(frames + 2 * BORDER_FRAMES);
    expect(chunk?.data[0]).toBe(0);
    expect(chunk?.data[BORDER_FRAMES * MEL_BINS]).toBe(1);
    expect(chunk?.data[chunk.data.length - 1]).toBe(0);
  });

  it('cuts a long piece into full-size chunks', () => {
    const frames = 4000;
    const chunks = splitIntoChunks({ data: new Float32Array(frames * MEL_BINS), frames });
    expect(chunks.map((c) => c.frames)).toEqual([CHUNK_FRAMES, CHUNK_FRAMES, CHUNK_FRAMES]);
  });
});

describe('stitch', () => {
  it('drops the borders and lets the earlier chunk win where two overlap', () => {
    const total = 20;
    const first = { start: -BORDER_FRAMES, values: new Float32Array(12 + 2 * BORDER_FRAMES).fill(1) };
    const second = { start: 2, values: new Float32Array(18 + BORDER_FRAMES).fill(2) };
    const piece = stitch([first, second], total);
    expect(Array.from(piece.subarray(0, 12))).toEqual(new Array(12).fill(1));
    expect(Array.from(piece.subarray(12, 14))).toEqual([2, 2]);
  });

  it('marks frames no chunk covers as certainly not a beat', () => {
    expect(Array.from(stitch([], 3))).toEqual([-1000, -1000, -1000]);
  });
});

describe('pickPeaks', () => {
  it('keeps frames above even odds that are the largest nearby', () => {
    expect(pickPeaks(logits(50, { 10: 3, 12: 2, 30: 0.5, 40: -0.1 }))).toEqual([10, 30]);
  });

  it('merges a flat-topped peak into its middle', () => {
    expect(pickPeaks(logits(50, { 20: 2, 21: 2 }))).toEqual([20.5]);
  });

  it('finds nothing in silence', () => {
    expect(pickPeaks(logits(50, {}))).toEqual([]);
  });
});

describe('framesToBeats', () => {
  it('converts frames to seconds and moves each downbeat onto a beat', () => {
    const beat = logits(300, { 50: 4, 100: 4, 150: 4, 200: 4 });
    const downbeat = logits(300, { 51: 3, 199: 3 });
    expect(framesToBeats(beat, downbeat)).toEqual({ beats: [1, 2, 3, 4], downbeats: [1, 4] });
  });

  it('returns no downbeats when there are no beats', () => {
    expect(framesToBeats(logits(100, {}), logits(100, { 10: 3 }))).toEqual({ beats: [], downbeats: [] });
  });
});
