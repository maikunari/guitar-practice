/** What the player is set to for the current track: speed, the A-B loop, snapping and saved loops. */
import { NO_OVERRIDE, type GridOverride, type SnapMode } from '../beats/grid';

export const SPEED_MIN = 0.5;
export const SPEED_MAX = 1.25;
export const SPEED_STEP = 0.05;
export const SPEED_FINE_STEP = 0.01;
/** Loops shorter than this are almost certainly a slip of the hand. */
export const MIN_LOOP_SECONDS = 0.1;
export const LOOP_COUNT_CHOICES: (number | null)[] = [null, 2, 4, 8];

export interface LoopRegion {
  /** Seconds. */
  a: number;
  b: number;
}

export interface SavedLoop extends LoopRegion {
  id: string;
  name: string;
}

export interface PracticeState {
  /** Playback speed, 1 = as recorded. Pitch stays the same at every speed. */
  speed: number;
  loop: LoopRegion | null;
  /** The loop region can be kept while looping is switched off. */
  loopOn: boolean;
  /** How many times the loop plays before stopping; null repeats until stopped. */
  loopCount: number | null;
  snap: SnapMode;
  savedLoops: SavedLoop[];
  gridOverride: GridOverride;
}

export const initialPractice: PracticeState = {
  speed: 1,
  loop: null,
  loopOn: false,
  loopCount: null,
  snap: 'bar',
  savedLoops: [],
  gridOverride: NO_OVERRIDE,
};

export type PracticeAction =
  | { type: 'restored'; state: PracticeState }
  | { type: 'speedSet'; speed: number }
  | { type: 'speedStepped'; delta: number }
  | { type: 'loopSet'; a: number; b: number }
  /** Set A; `fallbackEnd` is used for B when there is no loop yet or A lands past B. */
  | { type: 'loopStartSet'; t: number; fallbackEnd: number }
  /** Set B; `fallbackStart` is used for A when there is no loop yet or B lands before A. */
  | { type: 'loopEndSet'; t: number; fallbackStart: number }
  | { type: 'loopToggled' }
  | { type: 'loopCleared' }
  | { type: 'loopCountSet'; count: number | null }
  | { type: 'snapSet'; snap: SnapMode }
  | { type: 'loopSaved'; id: string; name: string }
  | { type: 'savedLoopChosen'; id: string }
  | { type: 'savedLoopDeleted'; id: string }
  | { type: 'gridOverrideSet'; override: GridOverride };

export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1;
  return Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, speed)) * 100) / 100;
}

/** A usable region with a before b, or null when it is too short to loop. */
export function normalizeLoop(a: number, b: number): LoopRegion | null {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const lo = Math.max(0, Math.min(a, b));
  const hi = Math.max(a, b);
  return hi - lo >= MIN_LOOP_SECONDS ? { a: lo, b: hi } : null;
}

function withLoop(state: PracticeState, loop: LoopRegion | null): PracticeState {
  return loop ? { ...state, loop, loopOn: true } : state;
}

export function practiceReducer(state: PracticeState, action: PracticeAction): PracticeState {
  switch (action.type) {
    case 'restored':
      return action.state;

    case 'speedSet':
      return { ...state, speed: clampSpeed(action.speed) };

    case 'speedStepped':
      return { ...state, speed: clampSpeed(state.speed + action.delta) };

    case 'loopSet':
      return withLoop(state, normalizeLoop(action.a, action.b));

    case 'loopStartSet': {
      const keepEnd = state.loop && action.t < state.loop.b - MIN_LOOP_SECONDS;
      return withLoop(state, normalizeLoop(action.t, keepEnd && state.loop ? state.loop.b : action.fallbackEnd));
    }

    case 'loopEndSet': {
      const keepStart = state.loop && action.t > state.loop.a + MIN_LOOP_SECONDS;
      return withLoop(state, normalizeLoop(keepStart && state.loop ? state.loop.a : action.fallbackStart, action.t));
    }

    case 'loopToggled':
      return state.loop ? { ...state, loopOn: !state.loopOn } : state;

    case 'loopCleared':
      return { ...state, loop: null, loopOn: false };

    case 'loopCountSet':
      return { ...state, loopCount: action.count !== null && action.count >= 1 ? Math.floor(action.count) : null };

    case 'snapSet':
      return { ...state, snap: action.snap };

    case 'loopSaved': {
      if (!state.loop) return state;
      const { a, b } = state.loop;
      const same = state.savedLoops.find((l) => Math.abs(l.a - a) < 0.01 && Math.abs(l.b - b) < 0.01);
      if (same) return state;
      const savedLoops = [...state.savedLoops, { id: action.id, name: action.name, a, b }].sort((x, y) => x.a - y.a);
      return { ...state, savedLoops };
    }

    case 'savedLoopChosen': {
      const saved = state.savedLoops.find((l) => l.id === action.id);
      return saved ? { ...state, loop: { a: saved.a, b: saved.b }, loopOn: true } : state;
    }

    case 'savedLoopDeleted':
      return { ...state, savedLoops: state.savedLoops.filter((l) => l.id !== action.id) };

    case 'gridOverrideSet':
      return { ...state, gridOverride: action.override };
  }
}

/** The loop the engine should apply right now, or null. */
export function effectiveLoop(state: PracticeState): (LoopRegion & { count: number | null }) | null {
  return state.loop && state.loopOn ? { ...state.loop, count: state.loopCount } : null;
}
