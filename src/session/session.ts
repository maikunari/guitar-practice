/**
 * The flow from choosing an audio file to having it ready to practise with:
 *
 *   empty -> reading -> decoding -> analyzing -> ready
 *                 \          \
 *                  +----------+-> failed
 *
 * The track can be played as soon as it is decoded ("analyzing" and "ready"
 * both carry it); analysis only adds the beat and bar lines. A failed analysis
 * still ends in "ready", without lines.
 *
 * Every step carries the request id of the file it belongs to, so a slow step
 * for a file the user has already replaced is ignored.
 */
import type { BeatAnalysis } from '../beats/grid';

export interface AudioFileRef {
  name: string;
  size: number;
}

export interface TrackInfo {
  /** Fingerprint of the file contents; the key for everything remembered about it. */
  id: string;
  name: string;
  /** Seconds. */
  duration: number;
  sampleRate: number;
  channels: number;
}

export type LoadStage = 'reading' | 'decoding';

export type SessionState =
  | { status: 'empty' }
  | { status: 'reading'; requestId: number; file: AudioFileRef }
  | { status: 'decoding'; requestId: number; file: AudioFileRef }
  | { status: 'analyzing'; requestId: number; file: AudioFileRef; track: TrackInfo; progress: number }
  | {
      status: 'ready';
      requestId: number;
      file: AudioFileRef;
      track: TrackInfo;
      beats: BeatAnalysis | null;
      /** Why there are no beat lines, when analysis failed. */
      beatsError: string | null;
    }
  | { status: 'failed'; requestId: number; file: AudioFileRef; stage: LoadStage; message: string };

export type SessionEvent =
  | { type: 'fileChosen'; requestId: number; file: AudioFileRef }
  | { type: 'readDone'; requestId: number }
  | { type: 'decodeDone'; requestId: number; track: TrackInfo }
  | { type: 'analysisProgress'; requestId: number; progress: number }
  | { type: 'analysisDone'; requestId: number; beats: BeatAnalysis }
  | { type: 'analysisFailed'; requestId: number; message: string }
  | { type: 'loadFailed'; requestId: number; message: string }
  | { type: 'closed' };

export const initialSession: SessionState = { status: 'empty' };

function isCurrent(state: SessionState, requestId: number): boolean {
  return state.status !== 'empty' && state.requestId === requestId;
}

export function sessionReducer(state: SessionState, event: SessionEvent): SessionState {
  switch (event.type) {
    case 'fileChosen':
      // Choosing a file always wins, whatever was going on.
      return { status: 'reading', requestId: event.requestId, file: event.file };

    case 'closed':
      return initialSession;

    case 'readDone':
      if (state.status !== 'reading' || !isCurrent(state, event.requestId)) return state;
      return { status: 'decoding', requestId: state.requestId, file: state.file };

    case 'decodeDone':
      if (state.status !== 'decoding' || !isCurrent(state, event.requestId)) return state;
      return { status: 'analyzing', requestId: state.requestId, file: state.file, track: event.track, progress: 0 };

    case 'analysisProgress':
      if (state.status !== 'analyzing' || !isCurrent(state, event.requestId)) return state;
      return { ...state, progress: Math.min(1, Math.max(state.progress, event.progress)) };

    case 'analysisDone':
      if (state.status !== 'analyzing' || !isCurrent(state, event.requestId)) return state;
      return {
        status: 'ready',
        requestId: state.requestId,
        file: state.file,
        track: state.track,
        beats: event.beats,
        beatsError: null,
      };

    case 'analysisFailed':
      if (state.status !== 'analyzing' || !isCurrent(state, event.requestId)) return state;
      return {
        status: 'ready',
        requestId: state.requestId,
        file: state.file,
        track: state.track,
        beats: null,
        beatsError: event.message,
      };

    case 'loadFailed':
      if ((state.status !== 'reading' && state.status !== 'decoding') || !isCurrent(state, event.requestId)) {
        return state;
      }
      return {
        status: 'failed',
        requestId: state.requestId,
        file: state.file,
        stage: state.status,
        message: event.message,
      };
  }
}

/** The decoded track, in the states where there is one. */
export function trackOf(state: SessionState): TrackInfo | null {
  return state.status === 'analyzing' || state.status === 'ready' ? state.track : null;
}

/** True while a file is on its way in and nothing can be played yet. */
export function isLoading(state: SessionState): boolean {
  return state.status === 'reading' || state.status === 'decoding';
}
