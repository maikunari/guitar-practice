import { describe, expect, it } from 'vitest';
import { barNumberAt, buildGrid, estimateBpm, lineAfter, lineBefore, snapTime, stepTime, type BeatAnalysis } from './grid';

/** 120 bpm from t=1.0, four beats per bar, twelve beats. */
const beats = Array.from({ length: 12 }, (_, i) => 1 + i * 0.5);
const analysis: BeatAnalysis = { beats, downbeats: [1, 3, 5] };

describe('buildGrid', () => {
  it('uses the detected downbeats as bar lines', () => {
    const grid = buildGrid(analysis);
    expect(grid.bars).toEqual([1, 3, 5]);
    expect(grid.beatsPerBar).toBe(4);
    expect(grid.bpm).toBeCloseTo(120);
  });

  it('pulls a downbeat that is slightly off onto its beat', () => {
    const grid = buildGrid({ beats, downbeats: [1.02, 2.97, 5.01] });
    expect(grid.bars).toEqual([1, 3, 5]);
  });

  it('shifts every bar line by whole beats', () => {
    expect(buildGrid(analysis, { beatsPerBar: null, shift: 1 }).bars).toEqual([1.5, 3.5, 5.5]);
    expect(buildGrid(analysis, { beatsPerBar: null, shift: -1 }).bars).toEqual([2.5, 4.5, 6.5]);
  });

  it('forces a number of beats per bar', () => {
    const grid = buildGrid(analysis, { beatsPerBar: 3, shift: 0 });
    expect(grid.bars).toEqual([1, 2.5, 4, 5.5]);
    expect(grid.beatsPerBar).toBe(3);
  });

  it('falls back to four beats per bar when fewer than two downbeats were found', () => {
    const grid = buildGrid({ beats, downbeats: [] }, { beatsPerBar: null, shift: 0 });
    expect(grid.bars).toEqual([]);
    expect(grid.beatsPerBar).toBe(4);
  });

  it('copes with no beats at all', () => {
    const grid = buildGrid({ beats: [], downbeats: [] });
    expect(grid.bars).toEqual([]);
    expect(grid.bpm).toBeNull();
  });
});

describe('snapTime', () => {
  const grid = buildGrid(analysis);

  it('snaps to the nearest bar or beat', () => {
    expect(snapTime(2.9, grid, 'bar', 10)).toBe(3);
    expect(snapTime(2.2, grid, 'beat', 10)).toBe(2);
    expect(snapTime(2.3, grid, 'beat', 10)).toBe(2.5);
  });

  it('leaves the time alone when snapping is off or there is no grid', () => {
    expect(snapTime(2.9, grid, 'off', 10)).toBe(2.9);
    expect(snapTime(2.9, null, 'bar', 10)).toBe(2.9);
  });

  it('treats the start and end of the track as lines', () => {
    expect(snapTime(0.2, grid, 'bar', 10)).toBe(0);
    expect(snapTime(9.4, grid, 'bar', 10)).toBe(10);
    expect(snapTime(-3, grid, 'off', 10)).toBe(0);
  });
});

describe('stepping between lines', () => {
  const grid = buildGrid(analysis);

  it('finds the next and previous line, skipping the one it is on', () => {
    expect(lineAfter(grid.bars, 3)).toBe(5);
    expect(lineBefore(grid.bars, 3)).toBe(1);
    expect(lineAfter(grid.bars, 5)).toBeNull();
    expect(lineBefore(grid.bars, 1)).toBeNull();
  });

  it('steps a loop end to the next or previous line of the active snap set', () => {
    expect(stepTime(3, 1, grid, 'bar', 10)).toBe(5);
    expect(stepTime(3, -1, grid, 'bar', 10)).toBe(1);
    expect(stepTime(3, 1, grid, 'beat', 10)).toBe(3.5);
    expect(stepTime(3, -1, grid, 'beat', 10)).toBe(2.5);
  });

  it('steps to the track edges past the first and last line', () => {
    expect(stepTime(5, 1, grid, 'bar', 10)).toBe(10);
    expect(stepTime(1, -1, grid, 'bar', 10)).toBe(0);
  });

  it('steps by one beat, or half a second without a grid, when not snapping', () => {
    expect(stepTime(3.2, 1, grid, 'off', 10)).toBeCloseTo(3.7);
    expect(stepTime(3.2, -1, null, 'bar', 10)).toBeCloseTo(2.7);
    expect(stepTime(0.2, -1, grid, 'off', 10)).toBe(0);
  });

  it('numbers bars from one and reports nothing before the first bar', () => {
    expect(barNumberAt(grid, 0.5)).toBeNull();
    expect(barNumberAt(grid, 1)).toBe(1);
    expect(barNumberAt(grid, 4.9)).toBe(2);
  });
});

describe('estimateBpm', () => {
  it('ignores a gap where a beat was missed', () => {
    expect(estimateBpm([0, 0.5, 1, 1.5, 2.9, 3.4])).toBeCloseTo(120);
  });

  it('averages out beat times rounded to the tracker frame', () => {
    // 96 bpm (0.625 s) rounded to 20 ms steps gives gaps of 0.62 and 0.64.
    const rounded = Array.from({ length: 40 }, (_, i) => Math.round((1.2 + i * 0.625) * 50) / 50);
    expect(estimateBpm(rounded)).toBeCloseTo(96, 0);
  });

  it('has no answer for fewer than two beats', () => {
    expect(estimateBpm([])).toBeNull();
    expect(estimateBpm([1])).toBeNull();
  });
});
