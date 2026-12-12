/**
 * What is remembered about each audio file between visits, in localStorage,
 * keyed by the file's fingerprint: the practice settings, the beat analysis
 * (so it is not recomputed) and how the tab lines up with the audio.
 *
 * Everything read back is checked field by field: stored data may be from an
 * older version or edited by hand, and a bad value must never break loading.
 */
import type { BeatAnalysis, GridOverride, SnapMode } from '../beats/grid';
import { clampSpeed, initialPractice, normalizeLoop, type PracticeState, type SavedLoop } from '../practice/practice';
import type { SyncPoint } from '../tab/sync';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredTab {
  /** Fingerprint of the tab file the sync points belong to. */
  id: string;
  fileName: string;
  trackIndex: number;
  syncPoints: SyncPoint[];
}

export interface StoredTrack {
  name: string;
  practice: PracticeState;
  beats: BeatAnalysis | null;
  tab: StoredTab | null;
}

const VERSION = 1;
const PREFIX = 'guitar-practice:track:';

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numbers = (v: unknown): number[] => (Array.isArray(v) ? v.filter(isNumber) : []);

function readPractice(raw: unknown): PracticeState {
  if (!isRecord(raw)) return initialPractice;
  const loopRaw = isRecord(raw.loop) ? raw.loop : null;
  const loop = loopRaw && isNumber(loopRaw.a) && isNumber(loopRaw.b) ? normalizeLoop(loopRaw.a, loopRaw.b) : null;
  const snap: SnapMode = raw.snap === 'beat' || raw.snap === 'off' ? raw.snap : 'bar';
  const savedLoops: SavedLoop[] = [];
  if (Array.isArray(raw.savedLoops)) {
    for (const item of raw.savedLoops) {
      if (!isRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string') continue;
      const region = isNumber(item.a) && isNumber(item.b) ? normalizeLoop(item.a, item.b) : null;
      if (region) savedLoops.push({ id: item.id, name: item.name, ...region });
    }
  }
  const overrideRaw = isRecord(raw.gridOverride) ? raw.gridOverride : {};
  const gridOverride: GridOverride = {
    beatsPerBar: isNumber(overrideRaw.beatsPerBar) && overrideRaw.beatsPerBar >= 1 ? Math.floor(overrideRaw.beatsPerBar) : null,
    shift: isNumber(overrideRaw.shift) ? Math.round(overrideRaw.shift) : 0,
  };
  return {
    speed: isNumber(raw.speed) ? clampSpeed(raw.speed) : 1,
    loop,
    loopOn: loop !== null && raw.loopOn === true,
    loopCount: isNumber(raw.loopCount) && raw.loopCount >= 1 ? Math.floor(raw.loopCount) : null,
    snap,
    savedLoops,
    gridOverride,
  };
}

function readBeats(raw: unknown): BeatAnalysis | null {
  if (!isRecord(raw) || !Array.isArray(raw.beats)) return null;
  return { beats: numbers(raw.beats), downbeats: numbers(raw.downbeats) };
}

function readTab(raw: unknown): StoredTab | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.fileName !== 'string') return null;
  const syncPoints: SyncPoint[] = [];
  if (Array.isArray(raw.syncPoints)) {
    for (const point of raw.syncPoints) {
      if (isRecord(point) && isNumber(point.scoreMs) && isNumber(point.audioSec)) {
        syncPoints.push({ scoreMs: point.scoreMs, audioSec: point.audioSec });
      }
    }
  }
  return {
    id: raw.id,
    fileName: raw.fileName,
    trackIndex: isNumber(raw.trackIndex) && raw.trackIndex >= 0 ? Math.floor(raw.trackIndex) : 0,
    syncPoints,
  };
}

export function loadTrack(store: KeyValueStore, id: string): StoredTrack | null {
  let parsed: unknown;
  try {
    const text = store.getItem(PREFIX + id);
    if (!text) return null;
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== VERSION) return null;
  return {
    name: typeof parsed.name === 'string' ? parsed.name : '',
    practice: readPractice(parsed.practice),
    beats: readBeats(parsed.beats),
    tab: readTab(parsed.tab),
  };
}

/** Returns false when the browser refused to store it (storage full or blocked). */
export function saveTrack(store: KeyValueStore, id: string, track: StoredTrack): boolean {
  try {
    store.setItem(PREFIX + id, JSON.stringify({ version: VERSION, ...track }));
    return true;
  } catch {
    return false;
  }
}

/** localStorage, or a store that forgets everything when the browser blocks it. */
export function browserStore(): KeyValueStore {
  try {
    const probe = 'guitar-practice:probe';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    const memory = new Map<string, string>();
    return {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => void memory.set(key, value),
      removeItem: (key) => void memory.delete(key),
    };
  }
}
