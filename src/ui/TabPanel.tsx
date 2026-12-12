/** The tab area: file, track and sync controls above the rendered tab. */
import { FileMusic, LocateFixed, X } from 'lucide-react';
import { useState } from 'react';
import { formatTime } from '../lib/format';
import type { SyncPoint } from '../tab/sync';
import type { TabState } from '../tab/tabState';
import type { Timeline } from '../tab/timeline';

export interface TabToolbarProps {
  tab: Extract<TabState, { status: 'ready' }>;
  timeline: Timeline;
  syncPoints: SyncPoint[];
  /** Bar to sync next, in playback order. */
  selectedBar: number;
  follow: boolean;
  hasAudio: boolean;
  onTrackChange: (index: number) => void;
  onSyncHere: () => void;
  onNudge: (seconds: number) => void;
  onRemoveSync: (scoreMs: number) => void;
  onClearSync: () => void;
  onFollowChange: (follow: boolean) => void;
  onClose: () => void;
}

const NUDGE_SECONDS = 0.02;

export function TabToolbar(props: TabToolbarProps) {
  const { tab, timeline, syncPoints, selectedBar } = props;
  const [showPoints, setShowPoints] = useState(false);
  const barNumber = (timeline.bars[selectedBar]?.index ?? 0) + 1;
  const barOfPoint = (point: SyncPoint) => (timeline.barAtMs(point.scoreMs + 1)?.index ?? 0) + 1;

  return (
    <div className="tab-toolbar">
      <div className="tab-title">
        <FileMusic size={16} aria-hidden />
        <span title={tab.fileName}>{tab.title || tab.fileName}</span>
        {tab.tracks.length > 1 && (
          <label>
            <span className="visually-hidden">Track</span>
            <select value={tab.trackIndex} onChange={(event) => props.onTrackChange(Number(event.target.value))}>
              {tab.tracks.map((track) => (
                <option key={track.index} value={track.index}>
                  {track.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {props.hasAudio && (
        <div className="tab-sync">
          <button type="button" className="small-button is-primary" onClick={props.onSyncHere} title="Line this bar up with the playhead (T)">
            Bar {barNumber} starts at the playhead
          </button>
          {syncPoints.length === 0 ? (
            <span className="muted">Not lined up yet. Click a bar, move the playhead to where it starts, then press T.</span>
          ) : (
            <>
              <button type="button" className="text-button" onClick={() => setShowPoints(!showPoints)} aria-expanded={showPoints}>
                {syncPoints.length === 1 ? '1 sync point' : `${syncPoints.length} sync points`}
              </button>
              <span className="nudge" role="group" aria-label="Shift the tab against the audio">
                <button type="button" className="small-button" onClick={() => props.onNudge(-NUDGE_SECONDS)} title="Tab cursor arrives 20 ms earlier">
                  Earlier
                </button>
                <button type="button" className="small-button" onClick={() => props.onNudge(NUDGE_SECONDS)} title="Tab cursor arrives 20 ms later">
                  Later
                </button>
              </span>
            </>
          )}
        </div>
      )}

      <div className="tab-actions">
        <button
          type="button"
          className={`toggle-button${props.follow ? ' is-on' : ''}`}
          aria-pressed={props.follow}
          onClick={() => props.onFollowChange(!props.follow)}
          title="Scroll the tab along with playback"
        >
          <LocateFixed size={16} />
          Follow
        </button>
        <button type="button" className="icon-button" onClick={props.onClose} title="Close the tab" aria-label="Close the tab">
          <X size={16} />
        </button>
      </div>

      {showPoints && syncPoints.length > 0 && (
        <ul className="sync-points">
          {syncPoints.map((point) => (
            <li key={point.scoreMs}>
              Bar {barOfPoint(point)} at {formatTime(point.audioSec, 2)}
              <button type="button" className="text-button" onClick={() => props.onRemoveSync(point.scoreMs)}>
                Remove
              </button>
            </li>
          ))}
          <li>
            <button type="button" className="text-button" onClick={props.onClearSync}>
              Remove all
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}
