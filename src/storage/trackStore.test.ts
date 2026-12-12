import { describe, expect, it } from 'vitest';
import { initialPractice } from '../practice/practice';
import { loadTrack, saveTrack, type KeyValueStore, type StoredTrack } from './trackStore';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const track: StoredTrack = {
  name: 'riff.mp3',
  practice: {
    ...initialPractice,
    speed: 0.7,
    loop: { a: 4, b: 9 },
    loopOn: true,
    loopCount: 4,
    snap: 'beat',
    savedLoops: [{ id: 'x', name: 'Bars 3-4', a: 4, b: 9 }],
    gridOverride: { beatsPerBar: 3, shift: 1 },
  },
  beats: { beats: [1, 1.5, 2], downbeats: [1] },
  tab: { id: 'tab1', fileName: 'riff.gp', trackIndex: 1, syncPoints: [{ scoreMs: 0, audioSec: 1.2 }] },
};

describe('trackStore', () => {
  it('reads back exactly what was saved, per file', () => {
    const store = memoryStore();
    expect(saveTrack(store, 'abc', track)).toBe(true);
    expect(loadTrack(store, 'abc')).toEqual(track);
    expect(loadTrack(store, 'other')).toBeNull();
  });

  it('returns nothing for unreadable or foreign data', () => {
    const store = memoryStore();
    store.setItem('guitar-practice:track:a', 'not json');
    store.setItem('guitar-practice:track:b', JSON.stringify({ version: 99, practice: {} }));
    store.setItem('guitar-practice:track:c', JSON.stringify([1, 2]));
    expect(loadTrack(store, 'a')).toBeNull();
    expect(loadTrack(store, 'b')).toBeNull();
    expect(loadTrack(store, 'c')).toBeNull();
  });

  it('repairs bad values instead of passing them on', () => {
    const store = memoryStore();
    store.setItem(
      'guitar-practice:track:abc',
      JSON.stringify({
        version: 1,
        name: 5,
        practice: {
          speed: 9,
          loop: { a: 5, b: 5 },
          loopOn: true,
          loopCount: -2,
          snap: 'sideways',
          savedLoops: [{ id: 'ok', name: 'Good', a: 1, b: 3 }, { id: 1, name: 'bad id', a: 1, b: 3 }, 'junk'],
          gridOverride: { beatsPerBar: 'x', shift: 1.4 },
        },
        beats: { beats: [1, 'two', 3], downbeats: null },
        tab: { id: 't', fileName: 'a.gp', trackIndex: -1, syncPoints: [{ scoreMs: 0, audioSec: 1 }, { scoreMs: 'x' }] },
      }),
    );
    expect(loadTrack(store, 'abc')).toEqual({
      name: '',
      practice: {
        speed: 1.25,
        loop: null,
        loopOn: false,
        loopCount: null,
        snap: 'bar',
        savedLoops: [{ id: 'ok', name: 'Good', a: 1, b: 3 }],
        gridOverride: { beatsPerBar: null, shift: 1 },
      },
      beats: { beats: [1, 3], downbeats: [] },
      tab: { id: 't', fileName: 'a.gp', trackIndex: 0, syncPoints: [{ scoreMs: 0, audioSec: 1 }] },
    });
  });

  it('uses defaults for missing sections', () => {
    const store = memoryStore();
    store.setItem('guitar-practice:track:abc', JSON.stringify({ version: 1 }));
    expect(loadTrack(store, 'abc')).toEqual({ name: '', practice: initialPractice, beats: null, tab: null });
  });

  it('reports when the browser refuses to store', () => {
    const full: KeyValueStore = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    expect(saveTrack(full, 'abc', track)).toBe(false);
  });
});
