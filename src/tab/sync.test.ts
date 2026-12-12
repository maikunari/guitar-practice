import { describe, expect, it } from 'vitest';
import { addSyncPoint, makeSyncMap, nudgeSyncPoints, removeSyncPoint, type SyncPoint } from './sync';

describe('makeSyncMap', () => {
  it('treats the two clocks as equal when nothing is synced', () => {
    const map = makeSyncMap([]);
    expect(map.toAudio(2500)).toBe(2.5);
    expect(map.toScore(2.5)).toBe(2500);
    expect(map.rateAt(0)).toBe(1);
  });

  it('offsets by one point and keeps the written tempo', () => {
    const map = makeSyncMap([{ scoreMs: 0, audioSec: 1.25 }]);
    expect(map.toAudio(0)).toBe(1.25);
    expect(map.toAudio(4000)).toBe(5.25);
    expect(map.toScore(0.25)).toBe(-1000);
    expect(map.rateAt(4000)).toBe(1);
  });

  it('follows a recording that is slower than written between two points', () => {
    const map = makeSyncMap([
      { scoreMs: 0, audioSec: 1 },
      { scoreMs: 10000, audioSec: 13 },
    ]);
    expect(map.toAudio(5000)).toBeCloseTo(7);
    expect(map.toScore(7)).toBeCloseTo(5000);
    expect(map.rateAt(5000)).toBeCloseTo(1.2);
    // Beyond the last point the last slope carries on.
    expect(map.toAudio(20000)).toBeCloseTo(25);
    expect(map.toScore(25)).toBeCloseTo(20000);
    // Before the first point too.
    expect(map.toAudio(-1000)).toBeCloseTo(-0.2);
  });

  it('uses each segment between three points and round-trips', () => {
    const points: SyncPoint[] = [
      { scoreMs: 0, audioSec: 2 },
      { scoreMs: 8000, audioSec: 10 },
      { scoreMs: 16000, audioSec: 20 },
    ];
    const map = makeSyncMap(points);
    expect(map.toAudio(4000)).toBeCloseTo(6);
    expect(map.toAudio(12000)).toBeCloseTo(15);
    for (const ms of [-500, 0, 3000, 8000, 11000, 16000, 19000]) {
      expect(map.toScore(map.toAudio(ms))).toBeCloseTo(ms);
    }
  });

  it('does not care about the order points are given in', () => {
    const map = makeSyncMap([
      { scoreMs: 10000, audioSec: 13 },
      { scoreMs: 0, audioSec: 1 },
    ]);
    expect(map.toAudio(5000)).toBeCloseTo(7);
  });
});

describe('addSyncPoint', () => {
  const start: SyncPoint[] = [
    { scoreMs: 0, audioSec: 1 },
    { scoreMs: 8000, audioSec: 9 },
  ];

  it('replaces the point at the same score position', () => {
    expect(addSyncPoint(start, { scoreMs: 0, audioSec: 1.5 })).toEqual([
      { scoreMs: 0, audioSec: 1.5 },
      { scoreMs: 8000, audioSec: 9 },
    ]);
  });

  it('keeps points sorted by score position', () => {
    expect(addSyncPoint(start, { scoreMs: 4000, audioSec: 5.2 }).map((p) => p.scoreMs)).toEqual([0, 4000, 8000]);
  });

  it('drops older points that would make time run backwards', () => {
    // Bar at 4000 ms tapped at 10 s: the old point (8000 ms at 9 s) cannot be right any more.
    expect(addSyncPoint(start, { scoreMs: 4000, audioSec: 10 })).toEqual([
      { scoreMs: 0, audioSec: 1 },
      { scoreMs: 4000, audioSec: 10 },
    ]);
  });

  it('drops a point that is almost at the same audio time', () => {
    expect(addSyncPoint(start, { scoreMs: 4000, audioSec: 9.01 })).toEqual([
      { scoreMs: 0, audioSec: 1 },
      { scoreMs: 4000, audioSec: 9.01 },
    ]);
  });
});

describe('editing points', () => {
  const points: SyncPoint[] = [
    { scoreMs: 0, audioSec: 1 },
    { scoreMs: 8000, audioSec: 9 },
  ];

  it('removes one point', () => {
    expect(removeSyncPoint(points, 8000)).toEqual([{ scoreMs: 0, audioSec: 1 }]);
  });

  it('nudges all points together', () => {
    expect(nudgeSyncPoints(points, -0.02).map((p) => p.audioSec)).toEqual([0.98, 8.98]);
  });
});
