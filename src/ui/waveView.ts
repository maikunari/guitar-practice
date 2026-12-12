/** The part of the track the main waveform shows. */
export interface WaveView {
  /** Seconds at the left edge. */
  start: number;
  /** Seconds visible. */
  span: number;
}

export const MIN_SPAN_SECONDS = 2;

/** Keeps the view inside the track and between the closest and the widest zoom. */
export function clampView(view: WaveView, duration: number): WaveView {
  const span = Math.min(Math.max(view.span, Math.min(MIN_SPAN_SECONDS, duration)), Math.max(duration, 0.001));
  const start = Math.min(Math.max(0, view.start), Math.max(0, duration - span));
  return { start, span };
}

/** Zooms by `factor` (above 1 shows more) keeping `anchor` seconds at the same place on screen. */
export function zoomView(view: WaveView, factor: number, anchor: number, duration: number): WaveView {
  const span = clampView({ start: 0, span: view.span * factor }, duration).span;
  const fraction = view.span > 0 ? (anchor - view.start) / view.span : 0.5;
  return clampView({ start: anchor - fraction * span, span }, duration);
}
