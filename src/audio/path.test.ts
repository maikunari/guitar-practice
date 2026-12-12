import { describe, expect, it } from 'vitest';
import { activeLoop, locate, pathLength, sourceRanges, type PathSpec } from './path';

const base: PathSpec = { startFrame: 0, totalFrames: 1000, loop: null };

describe('path without a loop', () => {
  it('runs forward and ends at the end of the track', () => {
    expect(locate(base, 250)).toEqual({ frame: 250, pass: 0, ended: null });
    expect(locate(base, 1000)).toEqual({ frame: 1000, pass: 0, ended: 'track-end' });
    expect(pathLength({ ...base, startFrame: 400 })).toBe(600);
  });

  it('reads one contiguous range, cut at the end of the track', () => {
    expect(sourceRanges({ ...base, startFrame: 900 }, 0, 500)).toEqual([{ start: 900, end: 1000 }]);
    expect(sourceRanges({ ...base, startFrame: 900 }, 100, 50)).toEqual([]);
  });
});

describe('path with a continuous loop', () => {
  const spec: PathSpec = { startFrame: 100, totalFrames: 1000, loop: { start: 200, end: 300, count: null } };

  it('plays the lead-in, then wraps from the loop end to the loop start', () => {
    expect(locate(spec, 50)).toEqual({ frame: 150, pass: 1, ended: null });
    expect(locate(spec, 199)).toEqual({ frame: 299, pass: 1, ended: null });
    expect(locate(spec, 200)).toEqual({ frame: 200, pass: 2, ended: null });
    expect(locate(spec, 200 + 100 * 7 + 30)).toEqual({ frame: 230, pass: 9, ended: null });
    expect(pathLength(spec)).toBe(Infinity);
  });

  it('reads ranges that wrap around the loop', () => {
    expect(sourceRanges(spec, 150, 200)).toEqual([
      { start: 250, end: 300 },
      { start: 200, end: 300 },
      { start: 200, end: 250 },
    ]);
  });
});

describe('path with a counted loop', () => {
  const spec: PathSpec = { startFrame: 200, totalFrames: 1000, loop: { start: 200, end: 300, count: 3 } };

  it('stops after the last pass and rests at the loop start', () => {
    expect(pathLength(spec)).toBe(300);
    expect(locate(spec, 299)).toEqual({ frame: 299, pass: 3, ended: null });
    expect(locate(spec, 300)).toEqual({ frame: 200, pass: 3, ended: 'loop-done' });
  });

  it('never reads past the last pass', () => {
    expect(sourceRanges(spec, 50, 500)).toEqual([
      { start: 250, end: 300 },
      { start: 200, end: 300 },
      { start: 200, end: 300 },
    ]);
    expect(sourceRanges(spec, 250, 500)).toEqual([{ start: 250, end: 300 }]);
  });

  it('counts a single pass', () => {
    const once: PathSpec = { ...spec, loop: { start: 200, end: 300, count: 1 } };
    expect(locate(once, 100)).toEqual({ frame: 200, pass: 1, ended: 'loop-done' });
  });
});

describe('when the loop does not apply', () => {
  it('ignores a loop the playhead has already passed', () => {
    const spec: PathSpec = { startFrame: 500, totalFrames: 1000, loop: { start: 200, end: 300, count: null } };
    expect(activeLoop(spec)).toBeNull();
    expect(locate(spec, 100)).toEqual({ frame: 600, pass: 0, ended: null });
  });

  it('ignores an empty region and clamps one that runs past the end', () => {
    expect(activeLoop({ ...base, loop: { start: 300, end: 300, count: null } })).toBeNull();
    expect(activeLoop({ ...base, loop: { start: 900, end: 5000, count: null } })).toEqual({
      start: 900,
      end: 1000,
      count: null,
    });
  });
});
