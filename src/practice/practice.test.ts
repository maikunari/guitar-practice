import { describe, expect, it } from 'vitest';
import {
  clampSpeed,
  effectiveLoop,
  initialPractice,
  normalizeLoop,
  practiceReducer,
  type PracticeAction,
  type PracticeState,
} from './practice';

function run(actions: PracticeAction[], from: PracticeState = initialPractice): PracticeState {
  return actions.reduce(practiceReducer, from);
}

describe('speed', () => {
  it('stays between half speed and 125%, in whole percent', () => {
    expect(clampSpeed(0.2)).toBe(0.5);
    expect(clampSpeed(3)).toBe(1.25);
    expect(clampSpeed(0.777)).toBe(0.78);
    expect(clampSpeed(Number.NaN)).toBe(1);
  });

  it('steps without drifting off whole percent', () => {
    const state = run(Array.from({ length: 7 }, () => ({ type: 'speedStepped', delta: -0.05 }) as const));
    expect(state.speed).toBe(0.65);
    expect(run([{ type: 'speedStepped', delta: -0.01 }], state).speed).toBe(0.64);
  });

  it('stops at the limits', () => {
    expect(run([{ type: 'speedSet', speed: 0.5 }, { type: 'speedStepped', delta: -0.05 }]).speed).toBe(0.5);
    expect(run([{ type: 'speedSet', speed: 1.25 }, { type: 'speedStepped', delta: 0.05 }]).speed).toBe(1.25);
  });
});

describe('setting the loop', () => {
  it('orders the ends and switches looping on', () => {
    const state = run([{ type: 'loopSet', a: 8, b: 4 }]);
    expect(state.loop).toEqual({ a: 4, b: 8 });
    expect(state.loopOn).toBe(true);
  });

  it('ignores a region too short to loop', () => {
    expect(normalizeLoop(4, 4.05)).toBeNull();
    expect(run([{ type: 'loopSet', a: 4, b: 4.05 }])).toEqual(initialPractice);
  });

  it('starts a loop from A alone, ending at the fallback', () => {
    expect(run([{ type: 'loopStartSet', t: 4, fallbackEnd: 6 }]).loop).toEqual({ a: 4, b: 6 });
  });

  it('moves A and keeps B while A stays before B', () => {
    const state = run([{ type: 'loopSet', a: 4, b: 8 }, { type: 'loopStartSet', t: 6, fallbackEnd: 99 }]);
    expect(state.loop).toEqual({ a: 6, b: 8 });
  });

  it('restarts the loop at A when A lands past B', () => {
    const state = run([{ type: 'loopSet', a: 4, b: 8 }, { type: 'loopStartSet', t: 10, fallbackEnd: 12 }]);
    expect(state.loop).toEqual({ a: 10, b: 12 });
  });

  it('moves B and keeps A while B stays after A', () => {
    const state = run([{ type: 'loopSet', a: 4, b: 8 }, { type: 'loopEndSet', t: 6, fallbackStart: 0 }]);
    expect(state.loop).toEqual({ a: 4, b: 6 });
  });

  it('ends a loop from B alone, or when B lands before A', () => {
    expect(run([{ type: 'loopEndSet', t: 6, fallbackStart: 4 }]).loop).toEqual({ a: 4, b: 6 });
    const state = run([{ type: 'loopSet', a: 4, b: 8 }, { type: 'loopEndSet', t: 3, fallbackStart: 1 }]);
    expect(state.loop).toEqual({ a: 1, b: 3 });
  });
});

describe('switching the loop on and off', () => {
  const looping = run([{ type: 'loopSet', a: 4, b: 8 }]);

  it('keeps the region when looping is switched off', () => {
    const off = run([{ type: 'loopToggled' }], looping);
    expect(off.loopOn).toBe(false);
    expect(off.loop).toEqual({ a: 4, b: 8 });
    expect(effectiveLoop(off)).toBeNull();
    expect(run([{ type: 'loopToggled' }], off).loopOn).toBe(true);
  });

  it('cannot switch on a loop that does not exist', () => {
    expect(run([{ type: 'loopToggled' }])).toEqual(initialPractice);
  });

  it('clears the region', () => {
    expect(run([{ type: 'loopCleared' }], looping)).toMatchObject({ loop: null, loopOn: false });
  });

  it('passes the count to the engine', () => {
    expect(effectiveLoop(run([{ type: 'loopCountSet', count: 4 }], looping))).toEqual({ a: 4, b: 8, count: 4 });
    expect(effectiveLoop(run([{ type: 'loopCountSet', count: 0 }], looping))).toEqual({ a: 4, b: 8, count: null });
  });
});

describe('saved loops', () => {
  const looping = run([{ type: 'loopSet', a: 4, b: 8 }]);
  const saved = run([{ type: 'loopSaved', id: 'x', name: 'Bars 3-4' }], looping);

  it('saves the current loop once', () => {
    expect(saved.savedLoops).toEqual([{ id: 'x', name: 'Bars 3-4', a: 4, b: 8 }]);
    expect(run([{ type: 'loopSaved', id: 'y', name: 'again' }], saved).savedLoops).toHaveLength(1);
  });

  it('saves nothing without a loop', () => {
    expect(run([{ type: 'loopSaved', id: 'x', name: 'n' }]).savedLoops).toEqual([]);
  });

  it('keeps saved loops in song order', () => {
    const state = run([{ type: 'loopSet', a: 1, b: 2 }, { type: 'loopSaved', id: 'y', name: 'Intro' }], saved);
    expect(state.savedLoops.map((l) => l.id)).toEqual(['y', 'x']);
  });

  it('recalls a saved loop and switches looping on', () => {
    const state = run([{ type: 'loopCleared' }, { type: 'savedLoopChosen', id: 'x' }], saved);
    expect(state.loop).toEqual({ a: 4, b: 8 });
    expect(state.loopOn).toBe(true);
  });

  it('deletes a saved loop without touching the current one', () => {
    const state = run([{ type: 'savedLoopDeleted', id: 'x' }], saved);
    expect(state.savedLoops).toEqual([]);
    expect(state.loop).toEqual({ a: 4, b: 8 });
  });
});

describe('other settings', () => {
  it('sets snapping and bar line corrections', () => {
    const state = run([
      { type: 'snapSet', snap: 'beat' },
      { type: 'gridOverrideSet', override: { beatsPerBar: 3, shift: 1 } },
    ]);
    expect(state.snap).toBe('beat');
    expect(state.gridOverride).toEqual({ beatsPerBar: 3, shift: 1 });
  });

  it('replaces everything when restored from storage', () => {
    const stored: PracticeState = { ...initialPractice, speed: 0.7, loop: { a: 1, b: 2 }, loopOn: true };
    expect(run([{ type: 'restored', state: stored }], run([{ type: 'speedSet', speed: 1.2 }]))).toEqual(stored);
  });
});
