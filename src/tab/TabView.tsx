/**
 * Renders the tab with alphaTab and draws our own cursor, loop highlight and
 * bar selection on top of it.
 *
 * alphaTab's built-in player is not used: the audio file is the clock, so the
 * cursor is placed every frame from the audio position (mapped to score time
 * by the caller) using alphaTab's layout bounds.
 */
import * as alphaTab from '@coderline/alphatab';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { capturePointer } from '../lib/pointer';
import type { TabTrack } from './tabState';
import { buildTimeline, type Timeline, type TimelineBar } from './timeline';

export interface TabScoreInfo {
  title: string;
  tracks: TabTrack[];
  /** The track to show when nothing is remembered: the first that is not percussion. */
  defaultTrackIndex: number;
  timeline: Timeline;
}

export interface TabViewProps {
  file: { id: string; bytes: Uint8Array };
  /** Track to show; null until the score has loaded. */
  trackIndex: number | null;
  /** Score time (ms) to put the cursor at, read every frame; null hides it. */
  readScoreMs: () => number | null;
  /** Scroll to keep the cursor's line in view. */
  follow: boolean;
  /** The loop in score time, highlighted over the bars it covers. */
  loopMs: { from: number; to: number } | null;
  /** Bar (in playback order) marked as the one to sync next. */
  selectedBar: number | null;
  onLoaded(info: TabScoreInfo): void;
  onFailed(message: string): void;
  /** A click on a beat: where it is in score time, and its bar in playback order. */
  onSeek(scoreMs: number, barOrder: number): void;
  /** A drag across bars, in playback order, inclusive. */
  onBarsSelected(fromOrder: number, toOrder: number): void;
}

const DRAG_THRESHOLD_PX = 6;
const FOLLOW_MARGIN_PX = 28;

interface Loaded {
  score: alphaTab.model.Score;
  lookup: alphaTab.midi.MidiTickLookup;
  timeline: Timeline;
}

/** alphaTab's own errors name internals; whatever went wrong, the file could not be read as a tab. */
const UNREADABLE = 'It is not a Guitar Pro or MusicXML file the tab view can read.';

export function TabView(props: TabViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const loopLayerRef = useRef<HTMLDivElement>(null);
  const selectionLayerRef = useRef<HTMLDivElement>(null);
  const barCursorRef = useRef<HTMLDivElement>(null);
  const beatCursorRef = useRef<HTMLDivElement>(null);

  const apiRef = useRef<alphaTab.AlphaTabApi | null>(null);
  const loadedRef = useRef<Loaded | null>(null);
  const currentOrderRef = useRef(0);
  const dragRef = useRef<{ fromOrder: number; toOrder: number; x: number; y: number; moved: boolean } | null>(null);
  const redrawRef = useRef<() => void>(() => {});

  // The latest props, for the long-lived event handlers and the frame loop.
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    propsRef.current = props;
  });

  const { file, trackIndex, loopMs, selectedBar } = props;

  // ---------------------------------------------------------------- alphaTab lifecycle
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const api = new alphaTab.AlphaTabApi(surface, {
      core: { fontDirectory: `${import.meta.env.BASE_URL}font/` },
      display: { staveProfile: alphaTab.StaveProfile.ScoreTab, layoutMode: alphaTab.LayoutMode.Page },
      player: { playerMode: alphaTab.PlayerMode.Disabled },
    });
    apiRef.current = api;
    loadedRef.current = null;
    let alive = true;

    api.scoreLoaded.on((score) => {
      if (!alive) return;
      try {
        // Some files ask for tab only or notation only; a fretted part is shown as both.
        for (const track of score.tracks) {
          for (const staff of track.staves) {
            if (staff.isStringed && !staff.isPercussion) {
              staff.showTablature = true;
              staff.showStandardNotation = true;
            }
          }
        }
        const generator = new alphaTab.midi.MidiFileGenerator(
          score,
          api.settings,
          new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()),
        );
        generator.generate();
        const lookup = generator.tickLookup;
        const timeline = buildTimeline(
          lookup.masterBars.map((bar) => ({
            index: bar.masterBar.index,
            startTick: bar.start,
            endTick: bar.end,
            tempoChanges: bar.tempoChanges.map((change) => ({ tick: change.tick, tempo: change.tempo })),
            numerator: bar.masterBar.timeSignatureNumerator,
          })),
          score.tempo,
        );
        loadedRef.current = { score, lookup, timeline };
        const firstPitched = score.tracks.find((track) => !track.staves.some((staff) => staff.isPercussion));
        propsRef.current.onLoaded({
          title: score.title || score.tracks[0]?.name || '',
          tracks: score.tracks.map((track) => ({ index: track.index, name: track.name || `Track ${track.index + 1}` })),
          defaultTrackIndex: firstPitched?.index ?? 0,
          timeline,
        });
      } catch {
        propsRef.current.onFailed(UNREADABLE);
      }
    });
    api.error.on(() => {
      if (alive && !loadedRef.current) propsRef.current.onFailed(UNREADABLE);
    });
    api.postRenderFinished.on(() => {
      if (alive) redrawRef.current();
    });

    // A copy: alphaTab may hand the buffer to its worker.
    if (!api.load(file.bytes.slice())) propsRef.current.onFailed(UNREADABLE);

    return () => {
      alive = false;
      apiRef.current = null;
      loadedRef.current = null;
      api.destroy();
    };
  }, [file]);

  // Show the chosen track.
  useEffect(() => {
    const api = apiRef.current;
    const loaded = loadedRef.current;
    if (!api || !loaded || trackIndex === null) return;
    const track = loaded.score.tracks[trackIndex];
    if (track && !(api.tracks.length === 1 && api.tracks[0] === track)) api.renderTracks([track]);
  }, [trackIndex, file]);

  // ---------------------------------------------------------------- loop and selection overlays
  useEffect(() => {
    const boxes = (layer: HTMLDivElement | null, bars: TimelineBar[], className: string) => {
      if (!layer) return;
      layer.replaceChildren();
      const bounds = apiRef.current?.boundsLookup;
      if (!bounds) return;
      const seen = new Set<number>();
      for (const bar of bars) {
        if (seen.has(bar.index)) continue;
        seen.add(bar.index);
        const box = bounds.findMasterBarByIndex(bar.index)?.visualBounds;
        if (!box) continue;
        const el = document.createElement('div');
        el.className = className;
        el.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px`;
        layer.append(el);
      }
    };

    redrawRef.current = () => {
      const timeline = loadedRef.current?.timeline;
      if (!timeline) return;
      const drag = dragRef.current;
      const loopBars = loopMs
        ? timeline.bars.filter((bar) => {
            const overlap = Math.min(bar.endMs, loopMs.to) - Math.max(bar.startMs, loopMs.from);
            return overlap > (bar.endMs - bar.startMs) / 2;
          })
        : [];
      boxes(loopLayerRef.current, loopBars, 'tab-loop-bar');
      const selecting =
        drag && drag.moved
          ? timeline.bars.filter((b) => b.order >= Math.min(drag.fromOrder, drag.toOrder) && b.order <= Math.max(drag.fromOrder, drag.toOrder))
          : [];
      const marked = selectedBar !== null && !selecting.length ? timeline.bars.filter((b) => b.order === selectedBar) : [];
      boxes(selectionLayerRef.current, selecting.length ? selecting : marked, selecting.length ? 'tab-selecting-bar' : 'tab-selected-bar');
    };
    redrawRef.current();
  }, [loopMs, selectedBar, file]);

  // ---------------------------------------------------------------- cursor, every frame
  useEffect(() => {
    let frame = 0;
    let hint: alphaTab.midi.MidiTickLookupFindBeatResult | null = null;
    let lastSystemY: number | null = null;

    const hide = () => {
      if (barCursorRef.current) barCursorRef.current.style.display = 'none';
      if (beatCursorRef.current) beatCursorRef.current.style.display = 'none';
    };

    const draw = () => {
      frame = requestAnimationFrame(draw);
      const api = apiRef.current;
      const loaded = loadedRef.current;
      const bounds = api?.boundsLookup;
      const ms = propsRef.current.readScoreMs();
      const barCursor = barCursorRef.current;
      const beatCursor = beatCursorRef.current;
      if (!api || !loaded || !bounds || ms === null || !barCursor || !beatCursor) return hide();
      const { timeline, lookup } = loaded;
      if (ms < -1 || ms > timeline.totalMs + 1 || api.tracks.length === 0) return hide();

      const tick = timeline.msToTick(Math.min(Math.max(ms, 0), Math.max(0, timeline.totalMs - 1)));
      currentOrderRef.current = timeline.barAtMs(ms)?.order ?? 0;
      const found = lookup.findBeat(new Set(api.tracks.map((track) => track.index)), tick, hint);
      hint = found;
      const beatBounds = found ? bounds.findBeat(found.beat) : null;
      if (!found || !beatBounds) return hide();

      const barBounds = beatBounds.barBounds.masterBarBounds;
      const box = barBounds.visualBounds;
      let nextX = beatBounds.realBounds.x + beatBounds.realBounds.w;
      const next = found.nextBeat ? bounds.findBeat(found.nextBeat.beat) : null;
      if (next && next.barBounds.masterBarBounds.staffSystemBounds === barBounds.staffSystemBounds && next.onNotesX > beatBounds.onNotesX) {
        nextX = next.onNotesX;
      }
      const through = found.tickDuration > 0 ? Math.min(1, Math.max(0, (tick - found.start) / found.tickDuration)) : 0;
      const x = beatBounds.onNotesX + (nextX - beatBounds.onNotesX) * through;

      barCursor.style.display = 'block';
      barCursor.style.transform = `translate(${box.x}px, ${box.y}px)`;
      barCursor.style.width = `${box.w}px`;
      barCursor.style.height = `${box.h}px`;
      beatCursor.style.display = 'block';
      beatCursor.style.transform = `translate(${x}px, ${box.y}px)`;
      beatCursor.style.height = `${box.h}px`;

      const scroller = scrollRef.current;
      if (scroller && propsRef.current.follow && !dragRef.current && lastSystemY !== box.y) {
        const above = box.y - FOLLOW_MARGIN_PX < scroller.scrollTop;
        const below = box.y + box.h + FOLLOW_MARGIN_PX > scroller.scrollTop + scroller.clientHeight;
        if (above || below) scroller.scrollTo({ top: Math.max(0, box.y - FOLLOW_MARGIN_PX), behavior: 'smooth' });
      }
      lastSystemY = box.y;
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [file]);

  // ---------------------------------------------------------------- clicking and dragging on the score
  /** The beat under the pointer and its bar in playback order (the repeat nearest the playhead). */
  const hit = (event: React.PointerEvent): { beat: alphaTab.model.Beat; bar: TimelineBar } | null => {
    const surface = surfaceRef.current;
    const loaded = loadedRef.current;
    const bounds = apiRef.current?.boundsLookup;
    if (!surface || !loaded || !bounds) return null;
    const rect = surface.getBoundingClientRect();
    const beat = bounds.getBeatAtPos(event.clientX - rect.left, event.clientY - rect.top);
    if (!beat) return null;
    const index = beat.voice.bar.masterBar.index;
    let best: TimelineBar | null = null;
    for (const bar of loaded.timeline.bars) {
      if (bar.index !== index) continue;
      if (!best || Math.abs(bar.order - currentOrderRef.current) < Math.abs(best.order - currentOrderRef.current)) best = bar;
    }
    return best ? { beat, bar: best } : null;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = hit(event);
    if (!target) return;
    dragRef.current = { fromOrder: target.bar.order, toOrder: target.bar.order, x: event.clientX, y: event.clientY, moved: false };
    capturePointer(event.currentTarget, event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_THRESHOLD_PX) return;
    drag.moved = true;
    const target = hit(event);
    if (target) drag.toOrder = target.bar.order;
    redrawRef.current();
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (drag.moved) {
      props.onBarsSelected(Math.min(drag.fromOrder, drag.toOrder), Math.max(drag.fromOrder, drag.toOrder));
    } else {
      const target = hit(event);
      const loaded = loadedRef.current;
      if (target && loaded) {
        props.onSeek(loaded.timeline.tickToMs(target.bar.startTick + target.beat.playbackStart), target.bar.order);
      }
    }
    redrawRef.current();
  };

  const onPointerCancel = () => {
    dragRef.current = null;
    redrawRef.current();
  };

  return (
    <div className="tab-scroll" ref={scrollRef}>
      <div
        className="tab-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <div className="tab-layer" ref={loopLayerRef} />
        <div className="tab-layer">
          <div className="tab-bar-cursor" ref={barCursorRef} />
        </div>
        <div ref={surfaceRef} className="tab-surface" />
        <div className="tab-layer" ref={selectionLayerRef} />
        <div className="tab-layer">
          <div className="tab-beat-cursor" ref={beatCursorRef} />
        </div>
      </div>
    </div>
  );
}
