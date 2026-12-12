/** Bar and beat lines over the audio taken from the tab, once the two are lined up. */
import { estimateBpm, type Grid } from '../beats/grid';
import type { SyncMap } from './sync';
import { beatTimesInBar, type Timeline } from './timeline';

const EDGE_TOLERANCE = 0.02;

export function gridFromTimeline(timeline: Timeline, sync: SyncMap, duration: number): Grid | null {
  const bars: number[] = [];
  const barLabels: number[] = [];
  const beats: number[] = [];
  const inAudio = (t: number) => t >= -EDGE_TOLERANCE && t <= duration + EDGE_TOLERANCE;
  for (const bar of timeline.bars) {
    const start = sync.toAudio(bar.startMs);
    if (inAudio(start)) {
      bars.push(Math.max(0, start));
      barLabels.push(bar.index + 1);
    }
    for (const beatMs of beatTimesInBar(bar)) {
      const beat = sync.toAudio(beatMs);
      if (inAudio(beat)) beats.push(Math.max(0, beat));
    }
  }
  if (bars.length === 0) return null;
  return {
    beats,
    bars,
    barLabels,
    beatsPerBar: timeline.bars[0]?.numerator ?? 4,
    firstBarNumber: barLabels[0] ?? 1,
    bpm: estimateBpm(beats),
  };
}
