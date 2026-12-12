import { describe, expect, it } from 'vitest';
import { initialTab, tabReducer, type TabEvent, type TabState } from './tabState';

const tracks = [
  { index: 0, name: 'Lead guitar' },
  { index: 1, name: 'Bass' },
];

function run(events: TabEvent[], from: TabState = initialTab): TabState {
  return events.reduce(tabReducer, from);
}

const loading: TabEvent[] = [{ type: 'tabChosen', requestId: 1, fileName: 'song.gp' }];
const ready: TabEvent[] = [...loading, { type: 'tabLoaded', requestId: 1, title: 'Song', tracks, trackIndex: 0 }];

describe('tabReducer', () => {
  it('goes none -> loading -> ready', () => {
    expect(run(loading)).toEqual({ status: 'loading', requestId: 1, fileName: 'song.gp' });
    expect(run(ready)).toEqual({ status: 'ready', requestId: 1, fileName: 'song.gp', title: 'Song', tracks, trackIndex: 0 });
  });

  it('goes loading -> failed with the reason', () => {
    expect(run([...loading, { type: 'tabFailed', requestId: 1, message: 'not a tab file' }])).toEqual({
      status: 'failed',
      requestId: 1,
      fileName: 'song.gp',
      message: 'not a tab file',
    });
  });

  it('ignores a load that finishes after another file was chosen', () => {
    const second = run([...loading, { type: 'tabChosen', requestId: 2, fileName: 'other.xml' }]);
    expect(tabReducer(second, { type: 'tabLoaded', requestId: 1, title: 'Song', tracks, trackIndex: 0 })).toBe(second);
    expect(tabReducer(second, { type: 'tabFailed', requestId: 1, message: 'x' })).toBe(second);
  });

  it('does not fail a tab that already loaded', () => {
    const state = run(ready);
    expect(tabReducer(state, { type: 'tabFailed', requestId: 1, message: 'late' })).toBe(state);
  });

  it('switches between the tracks the file has, and no others', () => {
    const state = run(ready);
    expect(tabReducer(state, { type: 'trackSelected', trackIndex: 1 })).toMatchObject({ trackIndex: 1 });
    expect(tabReducer(state, { type: 'trackSelected', trackIndex: 5 })).toBe(state);
    expect(tabReducer(run(loading), { type: 'trackSelected', trackIndex: 1 })).toEqual(run(loading));
  });

  it('falls back to the first track when the remembered one is missing', () => {
    const state = run([...loading, { type: 'tabLoaded', requestId: 1, title: 'Song', tracks, trackIndex: 9 }]);
    expect(state).toMatchObject({ status: 'ready', trackIndex: 0 });
  });

  it('closes from any state and can open a new file after a failure', () => {
    expect(tabReducer(run(ready), { type: 'tabClosed' })).toEqual({ status: 'none' });
    const failed = run([...loading, { type: 'tabFailed', requestId: 1, message: 'x' }]);
    expect(tabReducer(failed, { type: 'tabChosen', requestId: 2, fileName: 'b.gp5' })).toMatchObject({
      status: 'loading',
      requestId: 2,
    });
  });
});
