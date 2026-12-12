/** Beat and bar lines over the audio, used for drawing, snapping and stepping. */

/** What the beat tracker returns: times in seconds. Every downbeat is also a beat. */
export interface BeatAnalysis {
  beats: number[];
  downbeats: number[];
}

/** Manual correction of the bar lines when the tracker hears the "one" in the wrong place. */
export interface GridOverride {
  /** Force this many beats per bar; null keeps what the tracker found. */
  beatsPerBar: number | null;
  /** Move every bar line this many beats later (negative: earlier). */
  shift: number;
}

export interface Grid {
  /** Beat times in seconds, ascending. */
  beats: number[];
  /** Bar start times in seconds, ascending. */
  bars: number[];
  beatsPerBar: number;
  /** Number shown for the first entry of `bars`. */
  firstBarNumber: number;
  /** Number shown for each bar when they do not simply count up (a tab with repeats). */
  barLabels?: number[];
  bpm: number | null;
}

export type SnapMode = 'bar' | 'beat' | 'off';

export const NO_OVERRIDE: GridOverride = { beatsPerBar: null, shift: 0 };

function nearestIndex(sorted: number[], t: number): number {
  if (sorted.length === 0) return -1;
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((sorted[mid] ?? 0) < t) lo = mid + 1;
    else hi = mid;
  }
  const after = sorted[lo] ?? Infinity;
  const before = lo > 0 ? (sorted[lo - 1] ?? -Infinity) : -Infinity;
  return t - before <= after - t && lo > 0 ? lo - 1 : lo;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function mostCommon(values: number[]): number | null {
  const counts = new Map<number, number>();
  let best: number | null = null;
  let bestCount = 0;
  for (const v of values) {
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

/**
 * Tempo from the typical gap between beats. Gaps far from the median (a missed
 * or extra beat) are left out, and the rest are averaged, which evens out the
 * tracker's 20 ms time steps.
 */
export function estimateBpm(beats: number[]): number | null {
  const gaps: number[] = [];
  for (let i = 1; i < beats.length; i++) gaps.push((beats[i] ?? 0) - (beats[i - 1] ?? 0));
  const typical = median(gaps);
  if (!typical || typical <= 0) return null;
  const steady = gaps.filter((gap) => Math.abs(gap - typical) <= typical * 0.25);
  const mean = steady.reduce((sum, gap) => sum + gap, 0) / steady.length;
  return 60 / mean;
}

export function buildGrid(analysis: BeatAnalysis, override: GridOverride = NO_OVERRIDE): Grid {
  const beats = analysis.beats;
  const downbeatIndexes = analysis.downbeats
    .map((t) => nearestIndex(beats, t))
    .filter((i, n, all) => i >= 0 && all.indexOf(i) === n)
    .sort((a, b) => a - b);

  const spans: number[] = [];
  for (let i = 1; i < downbeatIndexes.length; i++) {
    spans.push((downbeatIndexes[i] ?? 0) - (downbeatIndexes[i - 1] ?? 0));
  }
  const detected = mostCommon(spans) ?? 4;
  const beatsPerBar = override.beatsPerBar ?? detected;
  const bpm = estimateBpm(beats);

  let barIndexes: number[];
  if (override.beatsPerBar === null && override.shift === 0) {
    barIndexes = downbeatIndexes;
  } else {
    // Regular bars of `beatsPerBar` beats, anchored on the first detected downbeat plus the shift.
    const anchor = (downbeatIndexes[0] ?? 0) + override.shift;
    const first = ((anchor % beatsPerBar) + beatsPerBar) % beatsPerBar;
    barIndexes = [];
    for (let i = first; i < beats.length; i += beatsPerBar) barIndexes.push(i);
  }

  return {
    beats,
    bars: barIndexes.map((i) => beats[i] ?? 0),
    beatsPerBar,
    firstBarNumber: 1,
    bpm,
  };
}

function linesFor(grid: Grid | null, mode: SnapMode): number[] {
  if (!grid || mode === 'off') return [];
  return mode === 'bar' ? grid.bars : grid.beats;
}

/** The nearest grid line to `t`; the start and end of the track always count as lines. */
export function snapTime(t: number, grid: Grid | null, mode: SnapMode, duration: number): number {
  const clamped = Math.min(duration, Math.max(0, t));
  const lines = linesFor(grid, mode);
  if (lines.length === 0) return clamped;
  const edge = clamped < duration - clamped ? 0 : duration;
  const nearest = lines[nearestIndex(lines, clamped)];
  if (nearest === undefined) return edge;
  return Math.abs(nearest - clamped) <= Math.abs(edge - clamped) ? nearest : edge;
}

const EPSILON = 1e-4;

/** The first line strictly after `t`, or null when there is none. */
export function lineAfter(lines: number[], t: number): number | null {
  for (const line of lines) if (line > t + EPSILON) return line;
  return null;
}

/** The last line strictly before `t`, or null when there is none. */
export function lineBefore(lines: number[], t: number): number | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? 0;
    if (line < t - EPSILON) return line;
  }
  return null;
}

/** The next or previous line in the snap set from `t`; one beat (or half a second) when not snapping. */
export function stepTime(t: number, direction: -1 | 1, grid: Grid | null, mode: SnapMode, duration: number): number {
  const lines = linesFor(grid, mode);
  if (lines.length === 0) {
    const step = grid?.bpm ? 60 / grid.bpm : 0.5;
    return Math.min(duration, Math.max(0, t + direction * step));
  }
  const target = direction < 0 ? lineBefore(lines, t) : lineAfter(lines, t);
  return target ?? (direction < 0 ? 0 : duration);
}

/** Index into `grid.bars` of the bar containing `t`, or -1 before the first bar. */
export function barIndexAt(grid: Grid, t: number): number {
  let index = -1;
  for (let i = 0; i < grid.bars.length; i++) {
    if ((grid.bars[i] ?? 0) <= t + EPSILON) index = i;
    else break;
  }
  return index;
}

/** Number shown to the user for the bar at an index of `grid.bars`. */
export function barLabel(grid: Grid, index: number): number {
  return grid.barLabels?.[index] ?? grid.firstBarNumber + index;
}

/** Bar number shown to the user for a time, or null before the first bar. */
export function barNumberAt(grid: Grid, t: number): number | null {
  const index = barIndexAt(grid, t);
  return index < 0 ? null : barLabel(grid, index);
}
