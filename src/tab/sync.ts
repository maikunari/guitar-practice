/**
 * Maps between the tab's own clock (milliseconds at the tempo written in the
 * score) and the audio file's clock (seconds).
 *
 * One sync point lines the two up at a single place and assumes the recording
 * is played at the written tempo. Each extra point corrects the drift between
 * its neighbours: the mapping is a straight line between consecutive points
 * and carries the nearest line's slope beyond the first and last point.
 */

export interface SyncPoint {
  /** Position in the score, in milliseconds at the written tempo. */
  scoreMs: number;
  /** The same moment in the audio file, in seconds. */
  audioSec: number;
}

export interface SyncMap {
  toAudio(scoreMs: number): number;
  toScore(audioSec: number): number;
  /** Audio seconds per score second around a score position (1 = as written). */
  rateAt(scoreMs: number): number;
}

const SAME_PLACE_MS = 1;
/** Sync points closer than this (in either clock) give absurd slopes. */
const MIN_GAP_MS = 50;

function sorted(points: SyncPoint[]): SyncPoint[] {
  return [...points].sort((a, b) => a.scoreMs - b.scoreMs);
}

/**
 * Adds a point, replacing one at the same score position. Existing points that
 * no longer fit (they would make time run backwards around the new point) are
 * dropped: the newest tap wins.
 */
export function addSyncPoint(points: SyncPoint[], point: SyncPoint): SyncPoint[] {
  const kept = points.filter((p) => {
    const scoreGap = p.scoreMs - point.scoreMs;
    const audioGapMs = (p.audioSec - point.audioSec) * 1000;
    if (Math.abs(scoreGap) < SAME_PLACE_MS) return false;
    if (Math.abs(scoreGap) < MIN_GAP_MS || Math.abs(audioGapMs) < MIN_GAP_MS) return false;
    return Math.sign(scoreGap) === Math.sign(audioGapMs);
  });
  return sorted([...kept, point]);
}

export function removeSyncPoint(points: SyncPoint[], scoreMs: number): SyncPoint[] {
  return points.filter((p) => Math.abs(p.scoreMs - scoreMs) >= SAME_PLACE_MS);
}

/** Moves every point by the same amount of audio time. */
export function nudgeSyncPoints(points: SyncPoint[], deltaSec: number): SyncPoint[] {
  return points.map((p) => ({ scoreMs: p.scoreMs, audioSec: p.audioSec + deltaSec }));
}

export function makeSyncMap(points: SyncPoint[]): SyncMap {
  const pts = sorted(points);
  const first = pts[0];
  if (!first) {
    return { toAudio: (ms) => ms / 1000, toScore: (sec) => sec * 1000, rateAt: () => 1 };
  }

  /** Index of the segment [i, i+1] to use for a value on the given axis. */
  const segmentFor = (value: number, axis: 'scoreMs' | 'audioSec'): number => {
    let i = 0;
    while (i < pts.length - 2 && value >= (pts[i + 1]?.[axis] ?? Infinity)) i++;
    return i;
  };

  /** Audio seconds per score millisecond over segment i. */
  const slope = (i: number): number => {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) return 1 / 1000;
    return (b.audioSec - a.audioSec) / (b.scoreMs - a.scoreMs);
  };

  return {
    toAudio(scoreMs) {
      const i = segmentFor(scoreMs, 'scoreMs');
      const a = pts[i] ?? first;
      return a.audioSec + (scoreMs - a.scoreMs) * slope(i);
    },
    toScore(audioSec) {
      const i = segmentFor(audioSec, 'audioSec');
      const a = pts[i] ?? first;
      return a.scoreMs + (audioSec - a.audioSec) / slope(i);
    },
    rateAt(scoreMs) {
      return slope(segmentFor(scoreMs, 'scoreMs')) * 1000;
    },
  };
}
