import { describe, expect, it } from 'vitest';
import { beatTimesInBar, buildTimeline, type TimelineBarInput } from './timeline';

const BAR = 960 * 4;

function bar(order: number, index: number, tempoChanges: { tick: number; tempo: number }[] = []): TimelineBarInput {
  return { index, startTick: order * BAR, endTick: (order + 1) * BAR, tempoChanges, numerator: 4 };
}

describe('buildTimeline', () => {
  it('times bars at a steady tempo', () => {
    const timeline = buildTimeline([bar(0, 0, [{ tick: 0, tempo: 120 }]), bar(1, 1), bar(2, 2)]);
    expect(timeline.bars.map((b) => b.startMs)).toEqual([0, 2000, 4000]);
    expect(timeline.totalMs).toBe(6000);
    expect(timeline.tickToMs(BAR + 960)).toBe(2500);
    expect(timeline.msToTick(2500)).toBe(BAR + 960);
  });

  it('applies a tempo change in the middle of a bar', () => {
    const timeline = buildTimeline([
      bar(0, 0, [{ tick: 0, tempo: 120 }]),
      bar(1, 1, [{ tick: BAR + 1920, tempo: 60 }]),
      bar(2, 2),
    ]);
    // Bar 2: two beats at 120 (1000 ms) then two beats at 60 (2000 ms).
    expect(timeline.bars[1]?.endMs).toBe(5000);
    expect(timeline.bars[2]?.endMs).toBe(9000);
    expect(timeline.tickToMs(BAR + 1920 + 960)).toBe(4000);
    expect(timeline.msToTick(4000)).toBe(BAR + 1920 + 960);
  });

  it('keeps repeated bars as separate entries in playback order', () => {
    const timeline = buildTimeline([bar(0, 0, [{ tick: 0, tempo: 120 }]), bar(1, 1), bar(2, 0), bar(3, 1)]);
    expect(timeline.bars.map((b) => [b.order, b.index, b.startMs])).toEqual([
      [0, 0, 0],
      [1, 1, 2000],
      [2, 0, 4000],
      [3, 1, 6000],
    ]);
  });

  it('finds the bar at a time and clamps outside the score', () => {
    const timeline = buildTimeline([bar(0, 0, [{ tick: 0, tempo: 120 }]), bar(1, 1)]);
    expect(timeline.barAtMs(-50)?.order).toBe(0);
    expect(timeline.barAtMs(1999)?.order).toBe(0);
    expect(timeline.barAtMs(2000)?.order).toBe(1);
    expect(timeline.barAtMs(99999)?.order).toBe(1);
  });

  it('uses the fallback tempo when the score gives none', () => {
    const timeline = buildTimeline([bar(0, 0)], 60);
    expect(timeline.totalMs).toBe(4000);
  });

  it('is empty for an empty score', () => {
    const timeline = buildTimeline([]);
    expect(timeline.bars).toEqual([]);
    expect(timeline.barAtMs(0)).toBeNull();
    expect(timeline.tickToMs(960)).toBe(500);
  });
});

describe('beatTimesInBar', () => {
  it('splits a bar evenly by its time signature', () => {
    const timeline = buildTimeline([{ index: 0, startTick: 0, endTick: 2880, tempoChanges: [{ tick: 0, tempo: 90 }], numerator: 3 }]);
    const first = timeline.bars[0];
    expect(first && beatTimesInBar(first).map((t) => Math.round(t))).toEqual([0, 667, 1333]);
  });
});
