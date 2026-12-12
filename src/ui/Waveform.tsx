/**
 * The waveform: an overview of the whole track and a zoomable main view with
 * bar and beat lines, the A-B loop with draggable ends, and the playhead.
 *
 * Click to move the playhead, drag across the wave to mark a loop, drag a loop
 * end to adjust it, double-click a bar to loop it.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { peakLevel, peakRange, type Peaks } from '../audio/peaks';
import { barIndexAt, barLabel, type Grid } from '../beats/grid';
import { formatTime } from '../lib/format';
import { capturePointer } from '../lib/pointer';
import type { LoopRegion } from '../practice/practice';
import { clampView, zoomView, type WaveView } from './waveView';

export interface WaveformProps {
  peaks: Peaks;
  duration: number;
  grid: Grid | null;
  loop: LoopRegion | null;
  loopOn: boolean;
  view: WaveView;
  playing: boolean;
  readPosition: () => number;
  snap: (seconds: number) => number;
  step: (seconds: number, direction: -1 | 1) => number;
  onViewChange: (view: WaveView) => void;
  onSeek: (seconds: number) => void;
  onLoopChange: (a: number, b: number) => void;
}

const MAIN_HEIGHT = 168;
const OVERVIEW_HEIGHT = 36;
const DRAG_THRESHOLD_PX = 4;
type Drag =
  | { kind: 'pending'; x: number; t: number }
  | { kind: 'region'; anchor: number }
  | { kind: 'handle'; end: 'a' | 'b'; other: number };

function cssColor(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

function useElementWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function prepareCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

function drawWave(
  ctx: CanvasRenderingContext2D,
  peaks: Peaks,
  level: number,
  from: number,
  span: number,
  width: number,
  top: number,
  height: number,
  colorAt: (seconds: number) => string,
) {
  const mid = top + height / 2;
  const scale = (height / 2 - 2) / Math.max(level, 0.05);
  const perPx = span / width;
  for (let x = 0; x < width; x++) {
    const t0 = from + x * perPx;
    const [min, max] = peakRange(peaks, t0, t0 + perPx);
    const y0 = mid - max * scale;
    const y1 = mid - min * scale;
    ctx.fillStyle = colorAt(t0 + perPx / 2);
    ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
  }
}

export function Waveform(props: WaveformProps) {
  const { peaks, duration, grid, loop, loopOn, view, playing, readPosition, snap, step, onViewChange, onSeek, onLoopChange } = props;
  const mainRef = useRef<HTMLDivElement>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement>(null);
  const overviewRef = useRef<HTMLDivElement>(null);
  const overviewCanvasRef = useRef<HTMLCanvasElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const overviewPlayheadRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const overviewDragRef = useRef(false);
  const [draft, setDraft] = useState<LoopRegion | null>(null);
  const width = useElementWidth(mainRef);
  const overviewWidth = useElementWidth(overviewRef);
  const level = peakLevel(peaks);

  const shown = draft ?? loop;
  const active = draft !== null || loopOn;
  const timeToX = (t: number) => ((t - view.start) / view.span) * width;
  const xToTime = useCallback(
    (clientX: number) => {
      const rect = mainRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return 0;
      return Math.min(duration, Math.max(0, view.start + ((clientX - rect.left) / rect.width) * view.span));
    },
    [duration, view.start, view.span],
  );

  // ---------------------------------------------------------------- main canvas
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas || width === 0) return;
    const ctx = prepareCanvas(canvas, width, MAIN_HEIGHT);
    if (!ctx) return;
    const colors = {
      wave: cssColor('--wave'),
      waveLoop: cssColor('--accent'),
      waveIdleLoop: cssColor('--wave-strong'),
      bar: cssColor('--grid-bar'),
      beat: cssColor('--grid-beat'),
      label: cssColor('--text-muted'),
      loopFill: cssColor('--accent-tint'),
      idleFill: cssColor('--surface-sunken'),
    };
    const end = view.start + view.span;
    const x = (t: number) => ((t - view.start) / view.span) * width;
    const labelBand = 18;

    if (shown) {
      ctx.fillStyle = active ? colors.loopFill : colors.idleFill;
      ctx.fillRect(x(shown.a), 0, x(shown.b) - x(shown.a), MAIN_HEIGHT);
    }

    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    if (grid && grid.beats.length > 0) {
      const beatGapPx = grid.bpm ? (60 / grid.bpm / view.span) * width : 0;
      if (beatGapPx >= 7) {
        ctx.fillStyle = colors.beat;
        for (const beat of grid.beats) {
          if (beat >= view.start && beat <= end) ctx.fillRect(Math.round(x(beat)), labelBand, 1, MAIN_HEIGHT - labelBand);
        }
      }
      const barGapPx = beatGapPx * grid.beatsPerBar;
      const every = barGapPx <= 0 ? 1 : Math.max(1, 2 ** Math.ceil(Math.log2(34 / barGapPx)));
      grid.bars.forEach((bar, i) => {
        if (bar < view.start - 1 || bar > end) return;
        const px = Math.round(x(bar));
        ctx.fillStyle = colors.bar;
        ctx.fillRect(px, 0, 1, MAIN_HEIGHT);
        if (i % every === 0) {
          ctx.fillStyle = colors.label;
          ctx.fillText(String(barLabel(grid, i)), px + 4, labelBand / 2);
        }
      });
    } else {
      // No bar lines yet: mark time instead.
      const steps = [1, 2, 5, 10, 15, 30, 60, 120];
      const step = steps.find((s) => (s / view.span) * width >= 64) ?? 300;
      for (let t = Math.ceil(view.start / step) * step; t <= end; t += step) {
        const px = Math.round(x(t));
        ctx.fillStyle = colors.beat;
        ctx.fillRect(px, 0, 1, MAIN_HEIGHT);
        ctx.fillStyle = colors.label;
        ctx.fillText(formatTime(t, 0), px + 4, labelBand / 2);
      }
    }

    drawWave(ctx, peaks, level, view.start, view.span, width, labelBand, MAIN_HEIGHT - labelBand, (t) => {
      if (shown && t >= shown.a && t < shown.b) return active ? colors.waveLoop : colors.waveIdleLoop;
      return colors.wave;
    });
  }, [peaks, level, grid, shown, active, view.start, view.span, width]);

  // ---------------------------------------------------------------- overview canvas
  useEffect(() => {
    const canvas = overviewCanvasRef.current;
    if (!canvas || overviewWidth === 0 || duration <= 0) return;
    const ctx = prepareCanvas(canvas, overviewWidth, OVERVIEW_HEIGHT);
    if (!ctx) return;
    if (shown) {
      ctx.fillStyle = cssColor(active ? '--accent-tint' : '--surface-sunken');
      ctx.fillRect((shown.a / duration) * overviewWidth, 0, ((shown.b - shown.a) / duration) * overviewWidth, OVERVIEW_HEIGHT);
    }
    const wave = cssColor('--wave');
    const accent = cssColor('--accent');
    drawWave(ctx, peaks, level, 0, duration, overviewWidth, 0, OVERVIEW_HEIGHT, (t) =>
      shown && active && t >= shown.a && t < shown.b ? accent : wave,
    );
  }, [peaks, level, shown, active, duration, overviewWidth]);

  // ---------------------------------------------------------------- playhead, every frame
  const viewRef = useRef(view);
  useLayoutEffect(() => {
    viewRef.current = view;
  });
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const position = readPosition();
      const current = viewRef.current;
      const main = playheadRef.current;
      if (main && width > 0) {
        const px = ((position - current.start) / current.span) * width;
        main.style.display = px < -1 || px > width + 1 ? 'none' : 'block';
        main.style.transform = `translateX(${px}px)`;
      }
      const small = overviewPlayheadRef.current;
      if (small && overviewWidth > 0 && duration > 0) {
        small.style.transform = `translateX(${(position / duration) * overviewWidth}px)`;
      }
      // Keep the playhead in view while playing, a page at a time.
      if (playing && !dragRef.current && current.span < duration) {
        const edge = current.start + current.span * 0.94;
        if (position > edge || position < current.start) {
          onViewChange(clampView({ start: position - current.span * 0.08, span: current.span }, duration));
        }
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [readPosition, playing, width, overviewWidth, duration, onViewChange]);

  // ---------------------------------------------------------------- zoom and pan with the wheel
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      const current = viewRef.current;
      const box = el.getBoundingClientRect();
      if (box.width === 0) return;
      if (event.ctrlKey || event.metaKey) {
        // Zoom around the pointer.
        event.preventDefault();
        const at = current.start + ((event.clientX - box.left) / box.width) * current.span;
        onViewChange(zoomView(current, Math.exp(event.deltaY * 0.01), at, duration));
      } else if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey) {
        event.preventDefault();
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        onViewChange(clampView({ start: current.start + (delta / box.width) * current.span, span: current.span }, duration));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [duration, onViewChange]);

  // ---------------------------------------------------------------- pointer: seek, mark a loop, move its ends
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const handle = (event.target as HTMLElement).dataset.handle as 'a' | 'b' | undefined;
    capturePointer(event.currentTarget, event.pointerId);
    if (handle && loop) {
      dragRef.current = { kind: 'handle', end: handle, other: handle === 'a' ? loop.b : loop.a };
      setDraft(loop);
    } else {
      dragRef.current = { kind: 'pending', x: event.clientX, t: xToTime(event.clientX) };
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    let drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === 'pending') {
      if (Math.abs(event.clientX - drag.x) < DRAG_THRESHOLD_PX) return;
      drag = dragRef.current = { kind: 'region', anchor: snap(drag.t) };
    }
    const t = snap(xToTime(event.clientX));
    const fixed = drag.kind === 'region' ? drag.anchor : drag.other;
    setDraft({ a: Math.min(fixed, t), b: Math.max(fixed, t) });
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (drag.kind === 'pending') onSeek(drag.t);
    else if (draft && draft.b > draft.a) onLoopChange(draft.a, draft.b);
    else if (drag.kind === 'region') onSeek(xToTime(event.clientX));
    setDraft(null);
  };

  const onPointerCancel = () => {
    dragRef.current = null;
    setDraft(null);
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!grid) return;
    const index = barIndexAt(grid, xToTime(event.clientX));
    const start = grid.bars[index];
    if (start === undefined) return;
    onLoopChange(start, grid.bars[index + 1] ?? duration);
  };

  const onHandleKey = (end: 'a' | 'b') => (event: React.KeyboardEvent) => {
    if (!loop || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    event.stopPropagation();
    const direction = event.key === 'ArrowLeft' ? -1 : 1;
    const moved = step(loop[end], direction);
    if (end === 'a' && moved < loop.b) onLoopChange(moved, loop.b);
    if (end === 'b' && moved > loop.a) onLoopChange(loop.a, moved);
  };

  // ---------------------------------------------------------------- overview: drag the window
  const moveView = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const centre = ((event.clientX - rect.left) / rect.width) * duration;
    onViewChange(clampView({ start: centre - view.span / 2, span: view.span }, duration));
  };

  const windowStyle = {
    left: `${(view.start / duration) * 100}%`,
    width: `${Math.min(100, (view.span / duration) * 100)}%`,
  };

  return (
    <div className="waveform">
      <div
        className="wave-overview"
        ref={overviewRef}
        style={{ height: OVERVIEW_HEIGHT }}
        onPointerDown={(event) => {
          capturePointer(event.currentTarget, event.pointerId);
          overviewDragRef.current = true;
          moveView(event);
        }}
        onPointerMove={(event) => {
          if (overviewDragRef.current) moveView(event);
        }}
        onPointerUp={() => (overviewDragRef.current = false)}
        onPointerCancel={() => (overviewDragRef.current = false)}
        title="Drag to move the view"
      >
        <canvas ref={overviewCanvasRef} style={{ width: '100%', height: OVERVIEW_HEIGHT }} />
        {view.span < duration && <div className="wave-window" style={windowStyle} />}
        <div className="wave-playhead" ref={overviewPlayheadRef} />
      </div>
      <div
        className="wave-main"
        ref={mainRef}
        style={{ height: MAIN_HEIGHT }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onDoubleClick={onDoubleClick}
      >
        <canvas ref={mainCanvasRef} style={{ width: '100%', height: MAIN_HEIGHT }} />
        {shown && width > 0 && (
          <>
            <div
              className={`wave-handle${active ? '' : ' is-idle'}`}
              style={{ transform: `translateX(${timeToX(shown.a)}px)` }}
              data-handle="a"
              role="slider"
              tabIndex={0}
              aria-label="Loop start"
              aria-valuemin={0}
              aria-valuemax={duration}
              aria-valuenow={shown.a}
              aria-valuetext={formatTime(shown.a)}
              onKeyDown={onHandleKey('a')}
            >
              <span data-handle="a">A</span>
            </div>
            <div
              className={`wave-handle is-end${active ? '' : ' is-idle'}`}
              style={{ transform: `translateX(${timeToX(shown.b)}px)` }}
              data-handle="b"
              role="slider"
              tabIndex={0}
              aria-label="Loop end"
              aria-valuemin={0}
              aria-valuemax={duration}
              aria-valuenow={shown.b}
              aria-valuetext={formatTime(shown.b)}
              onKeyDown={onHandleKey('b')}
            >
              <span data-handle="b">B</span>
            </div>
          </>
        )}
        <div className="wave-playhead" ref={playheadRef} />
      </div>
    </div>
  );
}
