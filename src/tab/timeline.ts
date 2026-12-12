/**
 * The score laid out in the order it is played (repeats unrolled), with the
 * time each bar starts at the written tempo. Built from alphaTab's tick lookup,
 * but kept free of alphaTab types so it can be tested on its own.
 */

export const TICKS_PER_QUARTER = 960;

export interface TempoChange {
  /** Absolute playback tick. */
  tick: number;
  /** Quarter notes per minute. */
  tempo: number;
}

export interface TimelineBarInput {
  /** Index of the bar in the score (the same bar appears again when repeated). */
  index: number;
  startTick: number;
  endTick: number;
  tempoChanges: TempoChange[];
  /** Beats per bar from the time signature. */
  numerator: number;
}

export interface TimelineBar extends TimelineBarInput {
  /** Position in playback order. */
  order: number;
  startMs: number;
  endMs: number;
}

interface TempoSegment {
  tick: number;
  ms: number;
  tempo: number;
}

export interface Timeline {
  bars: TimelineBar[];
  totalMs: number;
  totalTicks: number;
  tickToMs(tick: number): number;
  msToTick(ms: number): number;
  /** The bar being played at a score time, clamped to the first and last bar. */
  barAtMs(ms: number): TimelineBar | null;
}

/** Multiplies before dividing so whole beats come out as whole milliseconds. */
function ticksToMs(ticks: number, tempo: number): number {
  return (ticks * 60000) / (tempo * TICKS_PER_QUARTER);
}

function msToTicks(ms: number, tempo: number): number {
  return (ms * tempo * TICKS_PER_QUARTER) / 60000;
}

export function buildTimeline(inputs: TimelineBarInput[], fallbackTempo = 120): Timeline {
  const segments: TempoSegment[] = [];
  const bars: TimelineBar[] = [];
  let tempo = fallbackTempo;
  let ms = 0;
  let tick = inputs[0]?.startTick ?? 0;

  const advanceTo = (toTick: number) => {
    ms += ticksToMs(toTick - tick, tempo);
    tick = toTick;
  };
  const setTempo = (value: number) => {
    if (value <= 0) return;
    const last = segments[segments.length - 1];
    if (last && value === tempo) return;
    tempo = value;
    if (last && last.tick === tick) segments.pop();
    segments.push({ tick, ms, tempo });
  };

  inputs.forEach((input, order) => {
    advanceTo(input.startTick);
    const startMs = ms;
    if (segments.length === 0) setTempo(input.tempoChanges[0]?.tempo ?? fallbackTempo);
    for (const change of [...input.tempoChanges].sort((a, b) => a.tick - b.tick)) {
      advanceTo(Math.min(input.endTick, Math.max(input.startTick, change.tick)));
      setTempo(change.tempo);
    }
    advanceTo(input.endTick);
    bars.push({ ...input, order, startMs, endMs: ms });
  });

  const totalMs = ms;
  const totalTicks = tick;
  const firstSegment: TempoSegment = segments[0] ?? { tick: 0, ms: 0, tempo: fallbackTempo };

  const segmentBy = (value: number, key: 'tick' | 'ms'): TempoSegment => {
    let found = firstSegment;
    for (const segment of segments) {
      if (segment[key] <= value) found = segment;
      else break;
    }
    return found;
  };

  return {
    bars,
    totalMs,
    totalTicks,
    tickToMs(t) {
      const s = segmentBy(t, 'tick');
      return s.ms + ticksToMs(t - s.tick, s.tempo);
    },
    msToTick(m) {
      const s = segmentBy(m, 'ms');
      return s.tick + msToTicks(m - s.ms, s.tempo);
    },
    barAtMs(m) {
      let found = bars[0] ?? null;
      for (const bar of bars) {
        if (bar.startMs <= m + 1e-6) found = bar;
        else break;
      }
      return found;
    },
  };
}

/** Beat times (score ms) inside a bar, splitting it evenly by its time signature. */
export function beatTimesInBar(bar: TimelineBar): number[] {
  const beats = Math.max(1, bar.numerator);
  const step = (bar.endMs - bar.startMs) / beats;
  return Array.from({ length: beats }, (_, i) => bar.startMs + i * step);
}
