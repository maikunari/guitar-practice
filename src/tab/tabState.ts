/**
 * The flow for the tab file shown under the player:
 *
 *   none -> loading -> ready
 *                \-> failed
 *
 * Request ids guard against a slow load finishing after another file was chosen.
 */

export interface TabTrack {
  index: number;
  name: string;
}

export type TabState =
  | { status: 'none' }
  | { status: 'loading'; requestId: number; fileName: string }
  | { status: 'ready'; requestId: number; fileName: string; title: string; tracks: TabTrack[]; trackIndex: number }
  | { status: 'failed'; requestId: number; fileName: string; message: string };

export type TabEvent =
  | { type: 'tabChosen'; requestId: number; fileName: string }
  | { type: 'tabLoaded'; requestId: number; title: string; tracks: TabTrack[]; trackIndex: number }
  | { type: 'tabFailed'; requestId: number; message: string }
  | { type: 'trackSelected'; trackIndex: number }
  | { type: 'tabClosed' };

export const initialTab: TabState = { status: 'none' };

export function tabReducer(state: TabState, event: TabEvent): TabState {
  switch (event.type) {
    case 'tabChosen':
      return { status: 'loading', requestId: event.requestId, fileName: event.fileName };

    case 'tabClosed':
      return initialTab;

    case 'tabLoaded': {
      if (state.status !== 'loading' || state.requestId !== event.requestId) return state;
      const known = event.tracks.some((t) => t.index === event.trackIndex);
      return {
        status: 'ready',
        requestId: state.requestId,
        fileName: state.fileName,
        title: event.title,
        tracks: event.tracks,
        trackIndex: known ? event.trackIndex : (event.tracks[0]?.index ?? 0),
      };
    }

    case 'tabFailed':
      if (state.status !== 'loading' || state.requestId !== event.requestId) return state;
      return { status: 'failed', requestId: state.requestId, fileName: state.fileName, message: event.message };

    case 'trackSelected':
      if (state.status !== 'ready' || !state.tracks.some((t) => t.index === event.trackIndex)) return state;
      return { ...state, trackIndex: event.trackIndex };
  }
}
