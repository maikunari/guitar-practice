import { FileMusic, Keyboard, Music, ZoomIn, ZoomOut } from 'lucide-react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { getAudio } from './audio/audio';
import { computePeaks, type Peaks } from './audio/peaks';
import { findBeats } from './beats/client';
import { barIndexAt, barLabel, buildGrid, lineAfter, lineBefore, snapTime, stepTime, type Grid, type SnapMode } from './beats/grid';
import { mixToMono } from './beats/resample';
import { AUDIO_ACCEPT, fileKind, TAB_ACCEPT } from './lib/files';
import { fingerprint } from './lib/fingerprint';
import { formatFileSize, formatTime } from './lib/format';
import { effectiveLoop, initialPractice, practiceReducer, SPEED_FINE_STEP, SPEED_STEP } from './practice/practice';
import { initialSession, sessionReducer, trackOf } from './session/session';
import { deleteTabFile, loadTabFile, saveTabFile } from './storage/tabFiles';
import { browserStore, loadTrack, saveTrack } from './storage/trackStore';
import { addSyncPoint, makeSyncMap, nudgeSyncPoints, removeSyncPoint, type SyncPoint } from './tab/sync';
import { gridFromTimeline } from './tab/tabGrid';
import { initialTab, tabReducer } from './tab/tabState';
import { TabView, type TabScoreInfo } from './tab/TabView';
import type { Timeline } from './tab/timeline';
import { BeatInfo, LoopControl, SavedLoops, SnapControl, SpeedControl, Transport, VolumeControl, type BeatStatus } from './ui/Controls';
import { ShortcutsDialog } from './ui/Shortcuts';
import { TabToolbar } from './ui/TabPanel';
import { Waveform } from './ui/Waveform';
import { clampView, MIN_SPAN_SECONDS, zoomView, type WaveView } from './ui/waveView';

const store = browserStore();
let nextRequestId = 1;

const SAMPLE = {
  audioName: 'Practice sample.mp3',
  audioUrl: `${import.meta.env.BASE_URL}sample/practice-sample.mp3`,
  tabName: 'practice-sample.gp',
  tabUrl: `${import.meta.env.BASE_URL}sample/practice-sample.gp`,
  /** Bar 1 of the sample starts after 1.2 s of silence. */
  syncPoints: [{ scoreMs: 0, audioSec: 1.2 }] satisfies SyncPoint[],
};

const INITIAL_SPAN_SECONDS = 40;
const SNAP_ORDER: SnapMode[] = ['bar', 'beat', 'off'];

interface TabFile {
  id: string;
  name: string;
  bytes: Uint8Array;
}

interface TabRestore {
  syncPoints: SyncPoint[];
  trackIndex: number | null;
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.arrayBuffer();
}

export function App() {
  const { ctx, engine } = getAudio();
  const engineState = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const [session, dispatchSession] = useReducer(sessionReducer, initialSession);
  const [practice, dispatchPractice] = useReducer(practiceReducer, initialPractice);
  const [tab, dispatchTab] = useReducer(tabReducer, initialTab);

  const [peaks, setPeaks] = useState<Peaks | null>(null);
  const [view, setView] = useState<WaveView>({ start: 0, span: INITIAL_SPAN_SECONDS });
  const [volume, setVolume] = useState(1);
  const [tabFile, setTabFile] = useState<TabFile | null>(null);
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [syncPoints, setSyncPoints] = useState<SyncPoint[]>([]);
  const [selectedBar, setSelectedBar] = useState<number | null>(null);
  const [follow, setFollow] = useState(true);
  /** Track id whose remembered settings have been applied; saving waits for this. */
  const [hydratedId, setHydratedId] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);

  const sessionRequest = useRef(0);
  const tabRequest = useRef(0);
  const tabRestore = useRef<TabRestore | null>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const tabInput = useRef<HTMLInputElement>(null);

  const track = trackOf(session);
  const duration = track?.duration ?? 0;
  const playing = engineState.playing;

  // ---------------------------------------------------------------- bar lines and sync
  const syncMap = useMemo(() => makeSyncMap(syncPoints), [syncPoints]);
  const beats = session.status === 'ready' ? session.beats : null;
  const audioGrid = useMemo(() => (beats ? buildGrid(beats, practice.gridOverride) : null), [beats, practice.gridOverride]);
  const tabGrid = useMemo(
    () => (timeline && track && syncPoints.length > 0 ? gridFromTimeline(timeline, syncMap, track.duration) : null),
    [timeline, track, syncPoints.length, syncMap],
  );
  const grid: Grid | null = tabGrid ?? audioGrid;

  const beatStatus: BeatStatus = tabGrid
    ? { kind: 'tab', grid: tabGrid }
    : session.status === 'analyzing'
      ? { kind: 'analyzing', progress: session.progress }
      : audioGrid
        ? { kind: 'audio', grid: audioGrid }
        : session.status === 'ready' && session.beatsError
          ? { kind: 'failed', message: session.beatsError }
          : { kind: 'none' };

  const snap = useCallback((t: number) => snapTime(t, grid, practice.snap, duration), [grid, practice.snap, duration]);
  const stepSnapped = useCallback(
    (t: number, direction: -1 | 1) => stepTime(t, direction, grid, practice.snap, duration),
    [grid, practice.snap, duration],
  );
  const readPosition = useCallback(() => engine.position(), [engine]);
  const readLoopPass = useCallback(() => engine.loopPass(), [engine]);

  // ---------------------------------------------------------------- opening files
  const openTabBytes = useCallback((name: string, bytes: Uint8Array, restore: TabRestore | null) => {
    const requestId = nextRequestId++;
    tabRequest.current = requestId;
    tabRestore.current = restore;
    setTimeline(null);
    setSelectedBar(null);
    setSyncPoints(restore?.syncPoints ?? []);
    setTabFile({ id: fingerprint(bytes), name, bytes });
    dispatchTab({ type: 'tabChosen', requestId, fileName: name });
  }, []);

  const openAudio = useCallback(
    async (name: string, size: number, read: () => Promise<ArrayBuffer>, sampleTab = false) => {
      const requestId = nextRequestId++;
      sessionRequest.current = requestId;
      const current = () => sessionRequest.current === requestId;
      engine.unload();
      setPeaks(null);
      setHydratedId(null);
      setNotice(null);
      dispatchSession({ type: 'fileChosen', requestId, file: { name, size } });

      let bytes: ArrayBuffer;
      try {
        bytes = await read();
      } catch {
        dispatchSession({ type: 'loadFailed', requestId, message: 'The file could not be read.' });
        return;
      }
      if (!current()) return;
      dispatchSession({ type: 'readDone', requestId });

      const id = fingerprint(new Uint8Array(bytes));
      let buffer: AudioBuffer;
      try {
        buffer = await ctx.decodeAudioData(bytes);
      } catch {
        dispatchSession({
          type: 'loadFailed',
          requestId,
          message: 'This browser cannot play it as audio. MP3, M4A and WAV files work.',
        });
        return;
      }
      if (!current()) return;

      const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => buffer.getChannelData(c).slice());
      const mono = channels.length === 1 ? channels[0].slice() : mixToMono(channels);
      setPeaks(computePeaks(channels, buffer.sampleRate));
      setView({ start: 0, span: Math.min(buffer.duration, INITIAL_SPAN_SECONDS) });
      engine.load(channels);

      const stored = loadTrack(store, id);
      dispatchPractice({ type: 'restored', state: stored?.practice ?? initialPractice });
      dispatchSession({
        type: 'decodeDone',
        requestId,
        track: { id, name, duration: buffer.duration, sampleRate: buffer.sampleRate, channels: channels.length },
      });

      if (stored?.beats) {
        dispatchSession({ type: 'analysisDone', requestId, beats: stored.beats });
      } else {
        findBeats(mono, buffer.sampleRate, (progress) => dispatchSession({ type: 'analysisProgress', requestId, progress })).then(
          (analysis) => dispatchSession({ type: 'analysisDone', requestId, beats: analysis }),
          (error: unknown) =>
            dispatchSession({ type: 'analysisFailed', requestId, message: error instanceof Error ? error.message : String(error) }),
        );
      }

      // Bring back the tab that was used with this audio last time, with its sync points.
      const rememberedTab = stored?.tab ?? null;
      const tabBytes = rememberedTab ? await loadTabFile(id) : null;
      if (!current()) return;
      if (rememberedTab && tabBytes && fingerprint(new Uint8Array(tabBytes.bytes)) === rememberedTab.id) {
        openTabBytes(tabBytes.name, new Uint8Array(tabBytes.bytes), {
          syncPoints: rememberedTab.syncPoints,
          trackIndex: rememberedTab.trackIndex,
        });
      } else if (sampleTab) {
        try {
          const sampleBytes = await fetchBytes(SAMPLE.tabUrl);
          if (!current()) return;
          openTabBytes(SAMPLE.tabName, new Uint8Array(sampleBytes), { syncPoints: SAMPLE.syncPoints, trackIndex: null });
        } catch {
          setNotice('The sample tab could not be loaded.');
        }
      } else {
        // A tab that was already open stays, but its sync points belonged to the previous audio.
        setSyncPoints([]);
      }
      setHydratedId(id);
    },
    [ctx, engine, openTabBytes],
  );

  const openFiles = useCallback(
    (files: File[]) => {
      let handled = false;
      for (const file of files) {
        const kind = fileKind(file.name, file.type);
        if (kind === 'audio') {
          handled = true;
          void openAudio(file.name, file.size, () => file.arrayBuffer());
        } else if (kind === 'tab') {
          handled = true;
          void file.arrayBuffer().then(
            (bytes) => openTabBytes(file.name, new Uint8Array(bytes), null),
            () => setNotice(`${file.name} could not be read.`),
          );
        }
      }
      if (!handled && files[0]) setNotice(`${files[0].name} is not an audio or tab file this player opens.`);
    },
    [openAudio, openTabBytes],
  );

  const openSample = useCallback(() => {
    void openAudio(SAMPLE.audioName, 0, () => fetchBytes(SAMPLE.audioUrl), true);
  }, [openAudio]);

  const closeTab = useCallback(() => {
    dispatchTab({ type: 'tabClosed' });
    setTabFile(null);
    setTimeline(null);
    setSyncPoints([]);
    setSelectedBar(null);
    if (track) void deleteTabFile(track.id);
  }, [track]);

  const onTabLoaded = useCallback((info: TabScoreInfo) => {
    setTimeline(info.timeline);
    dispatchTab({
      type: 'tabLoaded',
      requestId: tabRequest.current,
      title: info.title,
      tracks: info.tracks,
      trackIndex: tabRestore.current?.trackIndex ?? info.defaultTrackIndex,
    });
  }, []);

  const onTabFailed = useCallback((message: string) => {
    dispatchTab({ type: 'tabFailed', requestId: tabRequest.current, message });
  }, []);

  // ---------------------------------------------------------------- keep the engine and storage in step
  const loop = effectiveLoop(practice);
  const trackId = track?.id ?? null;
  useEffect(() => {
    engine.setSpeed(practice.speed);
  }, [engine, practice.speed, trackId]);
  useEffect(() => {
    engine.setLoop(loop ? { a: loop.a, b: loop.b, count: loop.count } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the loop object is rebuilt every render
  }, [engine, loop?.a, loop?.b, loop?.count, trackId]);
  useEffect(() => {
    engine.setVolume(volume);
  }, [engine, volume]);

  useEffect(() => {
    if (!track || hydratedId !== track.id || tab.status === 'loading') return;
    const timer = setTimeout(() => {
      const saved = saveTrack(store, track.id, {
        name: track.name,
        practice,
        beats,
        tab:
          tabFile && tab.status === 'ready'
            ? { id: tabFile.id, fileName: tabFile.name, trackIndex: tab.trackIndex, syncPoints }
            : null,
      });
      if (!saved) setNotice('Settings for this file could not be saved in this browser.');
    }, 250);
    return () => clearTimeout(timer);
  }, [track, hydratedId, practice, beats, tabFile, tab, syncPoints]);

  useEffect(() => {
    if (track && hydratedId === track.id && tabFile && tab.status === 'ready') {
      void saveTabFile(track.id, { name: tabFile.name, bytes: tabFile.bytes.slice().buffer });
    }
  }, [track, hydratedId, tabFile, tab.status]);

  // ---------------------------------------------------------------- actions
  const setLoopRegion = useCallback(
    (a: number, b: number) => {
      const from = Math.max(0, Math.min(a, b));
      const to = Math.min(duration, Math.max(a, b));
      dispatchPractice({ type: 'loopSet', a: from, b: to });
      const position = engine.position();
      if (!engine.getSnapshot().playing && (position < from || position >= to)) engine.seek(from);
    },
    [duration, engine],
  );

  const setLoopStart = () => {
    const t = snap(engine.position());
    dispatchPractice({ type: 'loopStartSet', t, fallbackEnd: (grid && lineAfter(grid.bars, t)) ?? Math.min(duration, t + 4) });
  };

  const setLoopEnd = () => {
    const t = snap(engine.position());
    dispatchPractice({ type: 'loopEndSet', t, fallbackStart: (grid && lineBefore(grid.bars, t)) ?? Math.max(0, t - 4) });
  };

  const saveLoop = () => {
    if (!practice.loop) return;
    const { a, b } = practice.loop;
    let name = `${formatTime(a, 0)} to ${formatTime(b, 0)}`;
    if (grid) {
      const first = barIndexAt(grid, a + 0.05);
      const last = barIndexAt(grid, b - 0.05);
      if (first >= 0 && last >= first) {
        name = first === last ? `Bar ${barLabel(grid, first)}` : `Bars ${barLabel(grid, first)} to ${barLabel(grid, last)}`;
      }
    }
    dispatchPractice({ type: 'loopSaved', id: `${Date.now().toString(36)}${Math.round(a * 1000).toString(36)}`, name });
  };

  const chooseSavedLoop = (id: string) => {
    const saved = practice.savedLoops.find((l) => l.id === id);
    dispatchPractice({ type: 'savedLoopChosen', id });
    if (saved && !playing) engine.seek(saved.a);
  };

  const step = (direction: -1 | 1, fine: boolean) => {
    const position = engine.position();
    const lines = grid ? (fine ? grid.beats : grid.bars) : [];
    // While playing, "back" within the first moments of a bar goes to the bar before.
    const from = direction < 0 && playing ? position - 0.25 : position;
    const target = direction < 0 ? lineBefore(lines, from) : lineAfter(lines, from);
    engine.seek(target ?? position + direction * (fine ? 1 : 5));
  };

  const restart = () => engine.seek(loop ? loop.a : 0);

  const zoom = (factor: number) => {
    const position = engine.position();
    const centre = position >= view.start && position <= view.start + view.span ? position : view.start + view.span / 2;
    setView(zoomView(view, factor, centre, duration));
  };

  const zoomToLoop = () => {
    if (!practice.loop) return;
    const length = practice.loop.b - practice.loop.a;
    setView(clampView({ start: practice.loop.a - length * 0.1, span: length * 1.2 }, duration));
  };

  const syncSelectedBar = () => {
    if (!timeline || !track) return;
    const bar = timeline.bars[selectedBar ?? 0];
    if (bar) setSyncPoints((points) => addSyncPoint(points, { scoreMs: bar.startMs, audioSec: engine.position() }));
  };

  const readScoreMs = useCallback(() => (track ? syncMap.toScore(engine.position()) : null), [track, syncMap, engine]);

  const onTabSeek = useCallback(
    (scoreMs: number, barOrder: number) => {
      setSelectedBar(barOrder);
      if (track) engine.seek(syncMap.toAudio(scoreMs));
    },
    [track, syncMap, engine],
  );

  const onTabBarsSelected = useCallback(
    (fromOrder: number, toOrder: number) => {
      const first = timeline?.bars[fromOrder];
      const last = timeline?.bars[toOrder];
      if (!track || !first || !last) return;
      setSelectedBar(fromOrder);
      setLoopRegion(syncMap.toAudio(first.startMs), syncMap.toAudio(last.endMs));
    },
    [timeline, track, syncMap, setLoopRegion],
  );

  const loopMs = useMemo(
    () => (track && practice.loop && practice.loopOn ? { from: syncMap.toScore(practice.loop.a), to: syncMap.toScore(practice.loop.b) } : null),
    [track, practice.loop, practice.loopOn, syncMap],
  );

  // ---------------------------------------------------------------- keyboard
  const keyActions = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keyActions.current = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('dialog')) return;
      // Space always plays or pauses, even with a button or slider focused. Other keys are left
      // to the focused control when it uses them itself.
      const inField = !!target?.closest('select, textarea');
      const inSlider = !!target?.closest('input, [role="slider"]');
      const onButton = !!target?.closest('button');
      if (event.key === ' ' && inField) return;
      if (event.key === 'Enter' && (inField || inSlider || onButton)) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(event.key) && (inField || inSlider)) return;
      if (event.key === '?') {
        setShowShortcuts(true);
        return;
      }
      if (!track) return;
      const run = (action: () => void) => {
        event.preventDefault();
        action();
      };
      switch (event.key) {
        case ' ':
          return run(() => engine.toggle());
        case 'ArrowLeft':
          return run(() => step(-1, event.shiftKey));
        case 'ArrowRight':
          return run(() => step(1, event.shiftKey));
        case 'Home':
          return run(restart);
        case '[':
          return run(setLoopStart);
        case ']':
          return run(setLoopEnd);
        case 'l':
        case 'L':
          return run(() => dispatchPractice({ type: 'loopToggled' }));
        case 'Escape':
          return run(() => dispatchPractice({ type: 'loopCleared' }));
        case '-':
          return run(() => dispatchPractice({ type: 'speedStepped', delta: -SPEED_STEP }));
        case '_':
          return run(() => dispatchPractice({ type: 'speedStepped', delta: -SPEED_FINE_STEP }));
        case '=':
          return run(() => dispatchPractice({ type: 'speedStepped', delta: SPEED_STEP }));
        case '+':
          return run(() => dispatchPractice({ type: 'speedStepped', delta: SPEED_FINE_STEP }));
        case '0':
          return run(() => dispatchPractice({ type: 'speedSet', speed: 1 }));
        case 's':
        case 'S':
          return run(() => dispatchPractice({ type: 'snapSet', snap: SNAP_ORDER[(SNAP_ORDER.indexOf(practice.snap) + 1) % SNAP_ORDER.length] }));
        case 't':
        case 'T':
          return run(syncSelectedBar);
      }
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyActions.current(event);
    // Space was used on key down; this stops a focused button from also being pressed on key up.
    const onKeyUp = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (event.key === ' ' && target?.closest('button') && !target.closest('dialog')) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // ---------------------------------------------------------------- drag and drop anywhere
  const dragDepth = useRef(0);
  const hasFiles = (event: React.DragEvent) => Array.from(event.dataTransfer.types).includes('Files');
  const dropHandlers = {
    onDragEnter: (event: React.DragEvent) => {
      if (!hasFiles(event)) return;
      dragDepth.current += 1;
      setDropping(true);
    },
    onDragOver: (event: React.DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!hasFiles(event)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDropping(false);
    },
    onDrop: (event: React.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDropping(false);
      openFiles(Array.from(event.dataTransfer.files));
    },
  };

  const onPicked = (event: React.ChangeEvent<HTMLInputElement>) => {
    openFiles(Array.from(event.target.files ?? []));
    event.target.value = '';
  };

  // ---------------------------------------------------------------- render
  const loadingFile = session.status === 'reading' || session.status === 'decoding' ? session.file : null;

  return (
    <div className="app" {...dropHandlers}>
      <header className="app-header">
        <h1>Guitar practice</h1>
        {track && (
          <p className="track-name" title={track.name}>
            {track.name}
          </p>
        )}
        <div className="header-actions">
          {track && <VolumeControl volume={volume} onChange={setVolume} />}
          <button type="button" className="button" onClick={() => audioInput.current?.click()}>
            <Music size={16} />
            Open audio
          </button>
          <button type="button" className="button" onClick={() => tabInput.current?.click()}>
            <FileMusic size={16} />
            Open tab
          </button>
          <button type="button" className="icon-button" onClick={() => setShowShortcuts(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
            <Keyboard size={18} />
          </button>
        </div>
        <input ref={audioInput} type="file" accept={AUDIO_ACCEPT} hidden onChange={onPicked} />
        <input ref={tabInput} type="file" accept={TAB_ACCEPT} hidden onChange={onPicked} />
      </header>

      {(notice || engineState.error) && (
        <p className="notice" role="alert">
          {engineState.error ? `Playback stopped: ${engineState.error}` : notice}
          <button type="button" className="text-button" onClick={() => setNotice(null)} hidden={Boolean(engineState.error)}>
            Dismiss
          </button>
        </p>
      )}
      {engineState.quality === 'faster' && practice.speed !== 1 && (
        <p className="notice">This device could not keep up with the best slow-down, so a lighter one is in use.</p>
      )}

      <main className="app-main">
        {track && peaks ? (
          <section className="player" aria-label="Player">
            <div className="wave-toolbar">
              <SnapControl snap={practice.snap} dispatch={dispatchPractice} />
              <BeatInfo status={beatStatus} override={practice.gridOverride} dispatch={dispatchPractice} />
              <div className="zoom-buttons" role="group" aria-label="Zoom">
                <button type="button" className="icon-button" onClick={() => zoom(1.6)} disabled={view.span >= duration} title="Zoom out" aria-label="Zoom out">
                  <ZoomOut size={16} />
                </button>
                <button type="button" className="icon-button" onClick={() => zoom(1 / 1.6)} disabled={view.span <= MIN_SPAN_SECONDS} title="Zoom in" aria-label="Zoom in">
                  <ZoomIn size={16} />
                </button>
                {practice.loop && (
                  <button type="button" className="button" onClick={zoomToLoop}>
                    Zoom to loop
                  </button>
                )}
                <button type="button" className="button" onClick={() => setView({ start: 0, span: duration })} disabled={view.span >= duration}>
                  Whole track
                </button>
              </div>
            </div>
            <Waveform
              peaks={peaks}
              duration={duration}
              grid={grid}
              loop={practice.loop}
              loopOn={practice.loopOn}
              view={view}
              playing={playing}
              readPosition={readPosition}
              snap={snap}
              step={stepSnapped}
              onViewChange={setView}
              onSeek={(t) => engine.seek(t)}
              onLoopChange={setLoopRegion}
            />
            <div className="controls">
              <Transport
                playing={playing}
                duration={duration}
                grid={grid}
                looping={loop !== null}
                loopCount={practice.loopCount}
                readPosition={readPosition}
                readLoopPass={readLoopPass}
                onToggle={() => engine.toggle()}
                onRestart={restart}
              />
              <SpeedControl speed={practice.speed} bpm={grid?.bpm ?? null} dispatch={dispatchPractice} />
              <LoopControl practice={practice} dispatch={dispatchPractice} onSetStart={setLoopStart} onSetEnd={setLoopEnd} onSave={saveLoop} />
            </div>
            <SavedLoops
              loops={practice.savedLoops}
              current={practice.loop}
              onChoose={chooseSavedLoop}
              onDelete={(id) => dispatchPractice({ type: 'savedLoopDeleted', id })}
            />
          </section>
        ) : (
          <section className="start" aria-label="Open audio">
            {loadingFile ? (
              <p className="start-status" role="status">
                Opening {loadingFile.name}
                {loadingFile.size > 0 ? ` (${formatFileSize(loadingFile.size)})` : ''}…
              </p>
            ) : (
              <>
                {session.status === 'failed' && (
                  <p className="start-error" role="alert">
                    {session.file.name} did not open. {session.message}
                  </p>
                )}
                <h2>Drop an audio file here</h2>
                <p className="muted">MP3, M4A or WAV. The file stays on this device.</p>
                <div className="start-actions">
                  <button type="button" className="button is-primary" onClick={() => audioInput.current?.click()}>
                    Choose a file
                  </button>
                  <button type="button" className="button" onClick={openSample}>
                    Open the sample
                  </button>
                </div>
              </>
            )}
          </section>
        )}

        <section className="tab-panel" aria-label="Tab">
          {tabFile && tab.status !== 'none' && tab.status !== 'failed' ? (
            <>
              {tab.status === 'ready' && timeline ? (
                <TabToolbar
                  tab={tab}
                  timeline={timeline}
                  syncPoints={syncPoints}
                  selectedBar={selectedBar ?? 0}
                  follow={follow}
                  hasAudio={track !== null}
                  onTrackChange={(index) => dispatchTab({ type: 'trackSelected', trackIndex: index })}
                  onSyncHere={syncSelectedBar}
                  onNudge={(seconds) => setSyncPoints((points) => nudgeSyncPoints(points, seconds))}
                  onRemoveSync={(scoreMs) => setSyncPoints((points) => removeSyncPoint(points, scoreMs))}
                  onClearSync={() => setSyncPoints([])}
                  onFollowChange={setFollow}
                  onClose={closeTab}
                />
              ) : (
                <p className="tab-status" role="status">
                  Opening {tab.fileName}…
                </p>
              )}
              <TabView
                file={tabFile}
                trackIndex={tab.status === 'ready' ? tab.trackIndex : null}
                readScoreMs={readScoreMs}
                follow={follow && playing}
                loopMs={loopMs}
                selectedBar={track ? selectedBar : null}
                onLoaded={onTabLoaded}
                onFailed={onTabFailed}
                onSeek={onTabSeek}
                onBarsSelected={onTabBarsSelected}
              />
            </>
          ) : (
            <div className="tab-empty">
              {tab.status === 'failed' && (
                <p className="start-error" role="alert">
                  {tab.fileName} did not open. {tab.message}
                </p>
              )}
              <p className="muted">Open a Guitar Pro (.gp, .gp5, .gpx) or MusicXML file to follow the tab and loop by bars.</p>
              <button type="button" className="button" onClick={() => tabInput.current?.click()}>
                <FileMusic size={16} />
                Open tab
              </button>
            </div>
          )}
        </section>
      </main>

      <ShortcutsDialog open={showShortcuts} onClose={() => setShowShortcuts(false)} />
      {dropping && (
        <div className="drop-overlay" aria-hidden>
          <p>Drop audio or a tab file</p>
        </div>
      )}
    </div>
  );
}
