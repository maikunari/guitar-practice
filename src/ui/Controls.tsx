/** The row of controls under the waveform: transport, speed, loop, snapping and bar-line settings. */
import { Bookmark, Minus, Pause, Play, Plus, Repeat, SkipBack, Volume2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Grid, GridOverride, SnapMode } from '../beats/grid';
import { barNumberAt } from '../beats/grid';
import { formatPercent, formatTime } from '../lib/format';
import {
  LOOP_COUNT_CHOICES,
  SPEED_MAX,
  SPEED_MIN,
  SPEED_STEP,
  type LoopRegion,
  type PracticeAction,
  type PracticeState,
  type SavedLoop,
} from '../practice/practice';

/** Runs a callback every animation frame while mounted. */
function useFrame(callback: () => void) {
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  });
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      latest.current();
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
}

export interface TransportProps {
  playing: boolean;
  duration: number;
  grid: Grid | null;
  loopCount: number | null;
  looping: boolean;
  readPosition: () => number;
  readLoopPass: () => number;
  onToggle: () => void;
  onRestart: () => void;
}

export function Transport(props: TransportProps) {
  const timeRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  useFrame(() => {
    const position = props.readPosition();
    if (timeRef.current) timeRef.current.textContent = formatTime(position);
    if (barRef.current) {
      const bar = props.grid ? barNumberAt(props.grid, position) : null;
      const pass = props.looping && props.loopCount !== null && props.playing ? props.readLoopPass() : 0;
      const parts = [bar !== null ? `Bar ${bar}` : '', pass > 0 ? `pass ${pass} of ${props.loopCount}` : ''].filter(Boolean);
      barRef.current.textContent = parts.join(' · ');
    }
  });
  return (
    <div className="transport">
      <button type="button" className="icon-button" onClick={props.onRestart} title="Back to the start (Home)" aria-label="Back to the start">
        <SkipBack size={18} />
      </button>
      <button
        type="button"
        className="play-button"
        onClick={props.onToggle}
        title={props.playing ? 'Pause (Space)' : 'Play (Space)'}
        aria-label={props.playing ? 'Pause' : 'Play'}
      >
        {props.playing ? <Pause size={22} /> : <Play size={22} />}
      </button>
      <div className="time-readout">
        <div>
          <span className="time-now" ref={timeRef}>
            0:00.0
          </span>
          <span className="time-total"> / {formatTime(props.duration)}</span>
        </div>
        <span className="time-bar" ref={barRef} />
      </div>
    </div>
  );
}

export interface SpeedControlProps {
  speed: number;
  bpm: number | null;
  dispatch: (action: PracticeAction) => void;
}

export function SpeedControl({ speed, bpm, dispatch }: SpeedControlProps) {
  return (
    <div className="control-group" role="group" aria-label="Speed">
      <span className="control-label">Speed</span>
      <button
        type="button"
        className="icon-button"
        onClick={() => dispatch({ type: 'speedStepped', delta: -SPEED_STEP })}
        disabled={speed <= SPEED_MIN}
        title="Slower (-)"
        aria-label="Slower"
      >
        <Minus size={16} />
      </button>
      <input
        className="speed-slider"
        type="range"
        min={SPEED_MIN * 100}
        max={SPEED_MAX * 100}
        step={1}
        value={Math.round(speed * 100)}
        onChange={(event) => dispatch({ type: 'speedSet', speed: Number(event.target.value) / 100 })}
        aria-label="Speed in percent"
        list="speed-marks"
      />
      <datalist id="speed-marks">
        <option value={50} />
        <option value={75} />
        <option value={100} />
        <option value={125} />
      </datalist>
      <button
        type="button"
        className="icon-button"
        onClick={() => dispatch({ type: 'speedStepped', delta: SPEED_STEP })}
        disabled={speed >= SPEED_MAX}
        title="Faster (=)"
        aria-label="Faster"
      >
        <Plus size={16} />
      </button>
      <span className="speed-value">
        <strong>{formatPercent(speed)}</strong>
        {bpm !== null && <span className="muted"> {Math.round(bpm * speed)} bpm</span>}
      </span>
      {speed !== 1 && (
        <button type="button" className="text-button" onClick={() => dispatch({ type: 'speedSet', speed: 1 })} title="Full speed (0)">
          Reset
        </button>
      )}
    </div>
  );
}

export interface LoopControlProps {
  practice: PracticeState;
  dispatch: (action: PracticeAction) => void;
  onSetStart: () => void;
  onSetEnd: () => void;
  onSave: () => void;
}

export function LoopControl({ practice, dispatch, onSetStart, onSetEnd, onSave }: LoopControlProps) {
  const { loop, loopOn, loopCount } = practice;
  const saved = loop !== null && practice.savedLoops.some((s) => Math.abs(s.a - loop.a) < 0.01 && Math.abs(s.b - loop.b) < 0.01);
  return (
    <div className="control-group" role="group" aria-label="Loop">
      <button
        type="button"
        className={`toggle-button${loopOn ? ' is-on' : ''}`}
        onClick={() => dispatch({ type: 'loopToggled' })}
        disabled={!loop}
        aria-pressed={loopOn}
        title="Loop on or off (L)"
      >
        <Repeat size={16} />
        Loop
      </button>
      <button type="button" className="point-button" onClick={onSetStart} title="Set the loop start to the playhead ([)">
        <span className="point-letter">A</span>
        {loop ? formatTime(loop.a) : 'Set'}
      </button>
      <button type="button" className="point-button" onClick={onSetEnd} title="Set the loop end to the playhead (])">
        <span className="point-letter">B</span>
        {loop ? formatTime(loop.b) : 'Set'}
      </button>
      <label className="select-label">
        <span className="visually-hidden">Repeat</span>
        <select
          value={loopCount === null ? 'forever' : String(loopCount)}
          onChange={(event) => dispatch({ type: 'loopCountSet', count: event.target.value === 'forever' ? null : Number(event.target.value) })}
          title="How many times the loop plays"
        >
          {LOOP_COUNT_CHOICES.map((count) => (
            <option key={count ?? 'forever'} value={count === null ? 'forever' : String(count)}>
              {count === null ? 'Until stopped' : `${count} times`}
            </option>
          ))}
        </select>
      </label>
      {loop && (
        <>
          <button type="button" className="icon-button" onClick={onSave} disabled={saved} title={saved ? 'This loop is saved' : 'Save this loop'} aria-label="Save this loop">
            <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />
          </button>
          <button type="button" className="icon-button" onClick={() => dispatch({ type: 'loopCleared' })} title="Remove the loop (Esc)" aria-label="Remove the loop">
            <X size={16} />
          </button>
        </>
      )}
    </div>
  );
}

const SNAP_CHOICES: { value: SnapMode; label: string }[] = [
  { value: 'bar', label: 'Bars' },
  { value: 'beat', label: 'Beats' },
  { value: 'off', label: 'Off' },
];

export function SnapControl({ snap, dispatch }: { snap: SnapMode; dispatch: (action: PracticeAction) => void }) {
  return (
    <div className="control-group" role="radiogroup" aria-label="Snap loop ends to">
      <span className="control-label">Snap</span>
      <div className="segmented">
        {SNAP_CHOICES.map((choice) => (
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={snap === choice.value}
            className={snap === choice.value ? 'is-on' : ''}
            onClick={() => dispatch({ type: 'snapSet', snap: choice.value })}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export type BeatStatus =
  | { kind: 'analyzing'; progress: number }
  | { kind: 'failed'; message: string }
  | { kind: 'audio'; grid: Grid }
  | { kind: 'tab'; grid: Grid }
  | { kind: 'none' };

const BEATS_PER_BAR_CHOICES = [2, 3, 4, 5, 6, 7];

/** Says where the bar lines come from and lets the user correct the tracker's guess. */
export function BeatInfo({ status, override, dispatch }: { status: BeatStatus; override: GridOverride; dispatch: (action: PracticeAction) => void }) {
  const [open, setOpen] = useState(false);
  if (status.kind === 'none') return null;
  if (status.kind === 'analyzing') {
    return (
      <div className="beat-info" role="status">
        Finding bars and beats… {Math.round(status.progress * 100)}%
      </div>
    );
  }
  if (status.kind === 'failed') {
    return (
      <div className="beat-info" role="status">
        No bar lines: {status.message}
      </div>
    );
  }
  const { grid } = status;
  const tempo = grid.bpm ? `${Math.round(grid.bpm)} bpm` : 'Tempo unknown';
  if (status.kind === 'tab') return <div className="beat-info">{tempo} · bar lines from the tab</div>;
  return (
    <div className="beat-info">
      <span>
        {tempo} · {grid.beatsPerBar} beats per bar
      </span>
      <button type="button" className="text-button" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Done' : 'Fix bar lines'}
      </button>
      {open && (
        <span className="beat-fix">
          <label>
            Beats per bar{' '}
            <select
              value={override.beatsPerBar === null ? 'auto' : String(override.beatsPerBar)}
              onChange={(event) =>
                dispatch({
                  type: 'gridOverrideSet',
                  override: { ...override, beatsPerBar: event.target.value === 'auto' ? null : Number(event.target.value) },
                })
              }
            >
              <option value="auto">As detected</option>
              {BEATS_PER_BAR_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <span className="beat-shift">
            Move bar lines
            <button type="button" className="small-button" onClick={() => dispatch({ type: 'gridOverrideSet', override: { ...override, shift: override.shift - 1 } })}>
              One beat earlier
            </button>
            <button type="button" className="small-button" onClick={() => dispatch({ type: 'gridOverrideSet', override: { ...override, shift: override.shift + 1 } })}>
              One beat later
            </button>
          </span>
        </span>
      )}
    </div>
  );
}

export function VolumeControl({ volume, onChange }: { volume: number; onChange: (volume: number) => void }) {
  return (
    <label className="control-group volume" title="Volume">
      <Volume2 size={16} aria-hidden />
      <span className="visually-hidden">Volume</span>
      <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}

export interface SavedLoopsProps {
  loops: SavedLoop[];
  current: LoopRegion | null;
  onChoose: (id: string) => void;
  onDelete: (id: string) => void;
}

export function SavedLoops({ loops, current, onChoose, onDelete }: SavedLoopsProps) {
  if (loops.length === 0) return null;
  return (
    <div className="saved-loops" aria-label="Saved loops">
      <span className="control-label">Saved loops</span>
      <ul>
        {loops.map((loop) => {
          const isCurrent = current !== null && Math.abs(current.a - loop.a) < 0.01 && Math.abs(current.b - loop.b) < 0.01;
          return (
            <li key={loop.id} className={isCurrent ? 'is-on' : ''}>
              <button type="button" className="saved-loop" onClick={() => onChoose(loop.id)} title={`${formatTime(loop.a)} to ${formatTime(loop.b)}`}>
                {loop.name}
              </button>
              <button type="button" className="saved-loop-delete" onClick={() => onDelete(loop.id)} aria-label={`Delete ${loop.name}`} title="Delete">
                <X size={14} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
