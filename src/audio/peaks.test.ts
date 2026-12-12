import { describe, expect, it } from 'vitest';
import { computePeaks, peakLevel, peakRange } from './peaks';

describe('computePeaks', () => {
  it('stores the min and max of each block, mixed to mono', () => {
    const left = new Float32Array([0, 1, -1, 0, 0.5, 0.5]);
    const right = new Float32Array([0, 0, -1, 0, 0.5, -0.5]);
    const peaks = computePeaks([left, right], 4, 2);
    expect(peaks.blocks).toBe(3);
    expect(Array.from(peaks.data)).toEqual([0, 0.5, -1, 0, 0, 0.5]);
  });

  it('handles empty audio', () => {
    const peaks = computePeaks([], 44100);
    expect(peaks.blocks).toBe(0);
    expect(peakRange(peaks, 0, 1)).toEqual([0, 0]);
    expect(peakLevel(peaks)).toBe(0);
  });
});

describe('peakRange', () => {
  const samples = new Float32Array(8).map((_, i) => (i < 4 ? 0.25 : -0.75));
  const peaks = computePeaks([samples], 4, 2);

  it('covers every block the time range touches', () => {
    expect(peakRange(peaks, 0, 1)).toEqual([0.25, 0.25]);
    expect(peakRange(peaks, 0.5, 1.5)).toEqual([-0.75, 0.25]);
    expect(peakRange(peaks, 1, 2)).toEqual([-0.75, -0.75]);
  });

  it('always returns at least one block for a very narrow range', () => {
    expect(peakRange(peaks, 1.2, 1.2001)).toEqual([-0.75, -0.75]);
  });

  it('reports the loudest sample', () => {
    expect(peakLevel(peaks)).toBe(0.75);
  });
});
