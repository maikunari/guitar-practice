import { describe, expect, it } from 'vitest';
import { makeSyncMap } from './sync';
import { gridFromTimeline } from './tabGrid';
import { buildTimeline, type TimelineBarInput } from './timeline';

const BAR = 960 * 4;
const bars: TimelineBarInput[] = [0, 1, 0, 1, 2].map((index, order) => ({
  index,
  startTick: order * BAR,
  endTick: (order + 1) * BAR,
  tempoChanges: order === 0 ? [{ tick: 0, tempo: 120 }] : [],
  numerator: 4,
}));
const timeline = buildTimeline(bars);

describe('gridFromTimeline', () => {
  it('places the tab bars and beats on the audio through the sync points', () => {
    const grid = gridFromTimeline(timeline, makeSyncMap([{ scoreMs: 0, audioSec: 1 }]), 60);
    expect(grid?.bars).toEqual([1, 3, 5, 7, 9]);
    expect(grid?.beats.slice(0, 5)).toEqual([1, 1.5, 2, 2.5, 3]);
    expect(grid?.bpm).toBeCloseTo(120);
    expect(grid?.beatsPerBar).toBe(4);
  });

  it('labels repeated bars with the number printed in the tab', () => {
    const grid = gridFromTimeline(timeline, makeSyncMap([{ scoreMs: 0, audioSec: 1 }]), 60);
    expect(grid?.barLabels).toEqual([1, 2, 1, 2, 3]);
  });

  it('leaves out bars that fall outside the audio', () => {
    const grid = gridFromTimeline(timeline, makeSyncMap([{ scoreMs: 2000, audioSec: 0 }]), 5);
    expect(grid?.bars).toEqual([0, 2, 4]);
    expect(grid?.barLabels).toEqual([2, 1, 2]);
  });

  it('follows a slower recording', () => {
    const sync = makeSyncMap([
      { scoreMs: 0, audioSec: 0 },
      { scoreMs: 2000, audioSec: 3 },
    ]);
    expect(gridFromTimeline(timeline, sync, 60)?.bars).toEqual([0, 3, 6, 9, 12]);
  });

  it('gives no grid when the tab does not overlap the audio at all', () => {
    expect(gridFromTimeline(timeline, makeSyncMap([{ scoreMs: 0, audioSec: 100 }]), 5)).toBeNull();
  });
});
