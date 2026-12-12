/**
 * The route playback takes through the source audio: forward from a start
 * frame, around the loop region as many times as asked, then stop.
 *
 * Both the stretcher worker (which reads source frames along the route) and
 * the main thread (which turns "frames played so far" back into a position)
 * use these functions, so the cursor always agrees with what is heard.
 *
 * All values are source frames at the audio context's sample rate.
 */

export interface PathLoop {
  start: number;
  end: number;
  /** Number of times the region is played; null repeats until stopped. */
  count: number | null;
}

export interface PathSpec {
  startFrame: number;
  totalFrames: number;
  loop: PathLoop | null;
}

export type PathEnd = 'track-end' | 'loop-done';

export interface PathLocation {
  frame: number;
  /** 1-based pass through the loop region; 0 when no loop is in effect. */
  pass: number;
  ended: PathEnd | null;
}

/** The loop only takes effect when it is a real region the playhead has not already passed. */
export function activeLoop(spec: PathSpec): PathLoop | null {
  const loop = spec.loop;
  if (!loop) return null;
  const start = Math.max(0, loop.start);
  const end = Math.min(spec.totalFrames, loop.end);
  if (end - start < 1) return null;
  if (spec.startFrame >= end) return null;
  if (loop.count !== null && loop.count < 1) return null;
  return { start, end, count: loop.count };
}

/** Total frames along the route, or Infinity for a continuous loop. */
export function pathLength(spec: PathSpec): number {
  const loop = activeLoop(spec);
  if (!loop) return Math.max(0, spec.totalFrames - spec.startFrame);
  if (loop.count === null) return Infinity;
  return loop.end - spec.startFrame + (loop.count - 1) * (loop.end - loop.start);
}

/** Where the playhead is after `offset` source frames have been played along the route. */
export function locate(spec: PathSpec, offset: number): PathLocation {
  const loop = activeLoop(spec);
  const travelled = Math.max(0, offset);
  if (!loop) {
    const frame = spec.startFrame + travelled;
    if (frame >= spec.totalFrames) return { frame: spec.totalFrames, pass: 0, ended: 'track-end' };
    return { frame, pass: 0, ended: null };
  }
  const firstPass = loop.end - spec.startFrame;
  if (travelled < firstPass) return { frame: spec.startFrame + travelled, pass: 1, ended: null };
  const span = loop.end - loop.start;
  const beyond = travelled - firstPass;
  const extraPasses = Math.floor(beyond / span);
  if (loop.count !== null && extraPasses >= loop.count - 1) {
    return { frame: loop.start, pass: loop.count, ended: 'loop-done' };
  }
  return { frame: loop.start + (beyond - extraPasses * span), pass: extraPasses + 2, ended: null };
}

export interface SourceRange {
  start: number;
  end: number;
}

/**
 * The source ranges covering `count` frames of the route starting at the
 * whole-frame `offset`. Returns fewer frames than asked when the route ends.
 */
export function sourceRanges(spec: PathSpec, offset: number, count: number): SourceRange[] {
  const ranges: SourceRange[] = [];
  const loop = activeLoop(spec);
  let remaining = Math.min(count, pathLength(spec) - offset);
  let at = offset;
  while (remaining > 0) {
    const here = locate(spec, at);
    if (here.ended) break;
    const limit = loop ? loop.end : spec.totalFrames;
    const take = Math.min(remaining, limit - here.frame);
    if (take <= 0) break;
    ranges.push({ start: here.frame, end: here.frame + take });
    at += take;
    remaining -= take;
  }
  return ranges;
}
