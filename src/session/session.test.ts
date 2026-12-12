import { describe, expect, it } from 'vitest';
import {
  initialSession,
  isLoading,
  sessionReducer,
  trackOf,
  type SessionEvent,
  type SessionState,
  type TrackInfo,
} from './session';

const file = { name: 'riff.mp3', size: 1234 };
const track: TrackInfo = { id: 'abc', name: 'riff.mp3', duration: 30, sampleRate: 48000, channels: 2 };
const beats = { beats: [1, 1.5, 2, 2.5], downbeats: [1] };

function run(events: SessionEvent[], from: SessionState = initialSession): SessionState {
  return events.reduce(sessionReducer, from);
}

const toReading: SessionEvent[] = [{ type: 'fileChosen', requestId: 1, file }];
const toDecoding: SessionEvent[] = [...toReading, { type: 'readDone', requestId: 1 }];
const toAnalyzing: SessionEvent[] = [...toDecoding, { type: 'decodeDone', requestId: 1, track }];
const toReady: SessionEvent[] = [...toAnalyzing, { type: 'analysisDone', requestId: 1, beats }];

describe('the happy path', () => {
  it('goes empty -> reading -> decoding -> analyzing -> ready', () => {
    expect(run(toReading)).toEqual({ status: 'reading', requestId: 1, file });
    expect(run(toDecoding)).toEqual({ status: 'decoding', requestId: 1, file });
    expect(run(toAnalyzing)).toEqual({ status: 'analyzing', requestId: 1, file, track, progress: 0 });
    expect(run(toReady)).toEqual({ status: 'ready', requestId: 1, file, track, beats, beatsError: null });
  });

  it('has a playable track from the moment decoding finishes', () => {
    expect(trackOf(run(toDecoding))).toBeNull();
    expect(trackOf(run(toAnalyzing))).toEqual(track);
    expect(trackOf(run(toReady))).toEqual(track);
  });

  it('reports loading only before there is a track', () => {
    expect(isLoading(initialSession)).toBe(false);
    expect(isLoading(run(toReading))).toBe(true);
    expect(isLoading(run(toDecoding))).toBe(true);
    expect(isLoading(run(toAnalyzing))).toBe(false);
  });
});

describe('analysis', () => {
  it('tracks progress and never moves it backwards or past the end', () => {
    const half = run([...toAnalyzing, { type: 'analysisProgress', requestId: 1, progress: 0.5 }]);
    expect(half).toMatchObject({ status: 'analyzing', progress: 0.5 });
    expect(sessionReducer(half, { type: 'analysisProgress', requestId: 1, progress: 0.2 })).toMatchObject({ progress: 0.5 });
    expect(sessionReducer(half, { type: 'analysisProgress', requestId: 1, progress: 7 })).toMatchObject({ progress: 1 });
  });

  it('ends in ready without beat lines when analysis fails', () => {
    const state = run([...toAnalyzing, { type: 'analysisFailed', requestId: 1, message: 'model missing' }]);
    expect(state).toEqual({ status: 'ready', requestId: 1, file, track, beats: null, beatsError: 'model missing' });
  });

  it('ignores progress once ready', () => {
    const ready = run(toReady);
    expect(sessionReducer(ready, { type: 'analysisProgress', requestId: 1, progress: 0.9 })).toBe(ready);
  });
});

describe('failures', () => {
  it('records the stage that failed', () => {
    expect(run([...toReading, { type: 'loadFailed', requestId: 1, message: 'gone' }])).toEqual({
      status: 'failed',
      requestId: 1,
      file,
      stage: 'reading',
      message: 'gone',
    });
    expect(run([...toDecoding, { type: 'loadFailed', requestId: 1, message: 'not audio' }])).toMatchObject({
      status: 'failed',
      stage: 'decoding',
    });
  });

  it('cannot fail a track that already decoded', () => {
    const analyzing = run(toAnalyzing);
    expect(sessionReducer(analyzing, { type: 'loadFailed', requestId: 1, message: 'late' })).toBe(analyzing);
  });

  it('lets the user try another file after a failure', () => {
    const failed = run([...toReading, { type: 'loadFailed', requestId: 1, message: 'gone' }]);
    const other = { name: 'other.wav', size: 9 };
    expect(sessionReducer(failed, { type: 'fileChosen', requestId: 2, file: other })).toEqual({
      status: 'reading',
      requestId: 2,
      file: other,
    });
  });
});

describe('replacing a file mid-flow', () => {
  const other = { name: 'other.wav', size: 9 };

  it('ignores every late step of the file that was replaced', () => {
    const second = run([...toDecoding, { type: 'fileChosen', requestId: 2, file: other }]);
    const stale: SessionEvent[] = [
      { type: 'readDone', requestId: 1 },
      { type: 'decodeDone', requestId: 1, track },
      { type: 'analysisProgress', requestId: 1, progress: 0.5 },
      { type: 'analysisDone', requestId: 1, beats },
      { type: 'analysisFailed', requestId: 1, message: 'x' },
      { type: 'loadFailed', requestId: 1, message: 'x' },
    ];
    for (const event of stale) expect(sessionReducer(second, event)).toBe(second);
  });

  it('ignores steps that arrive out of order', () => {
    const reading = run(toReading);
    expect(sessionReducer(reading, { type: 'decodeDone', requestId: 1, track })).toBe(reading);
    expect(sessionReducer(reading, { type: 'analysisDone', requestId: 1, beats })).toBe(reading);
    expect(sessionReducer(initialSession, { type: 'readDone', requestId: 1 })).toBe(initialSession);
  });

  it('replaces a ready track with a new file', () => {
    expect(sessionReducer(run(toReady), { type: 'fileChosen', requestId: 2, file: other })).toEqual({
      status: 'reading',
      requestId: 2,
      file: other,
    });
  });
});

describe('closing', () => {
  it('returns to empty from any state', () => {
    for (const events of [toReading, toDecoding, toAnalyzing, toReady]) {
      expect(sessionReducer(run(events), { type: 'closed' })).toEqual({ status: 'empty' });
    }
  });
});
