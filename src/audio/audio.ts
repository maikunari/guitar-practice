import { PlaybackEngine } from './engine';

let instance: { ctx: AudioContext; engine: PlaybackEngine } | null = null;

/** The one audio context and engine for the page, created on first use. */
export function getAudio(): { ctx: AudioContext; engine: PlaybackEngine } {
  if (!instance) {
    const ctx = new AudioContext();
    instance = { ctx, engine: new PlaybackEngine(ctx) };
    // For checking playback from the browser console during development.
    if (import.meta.env.DEV) Object.assign(window, { __practiceAudio: instance });
  }
  return instance;
}
