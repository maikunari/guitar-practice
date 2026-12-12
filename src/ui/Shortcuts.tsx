import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';

const SHORTCUTS: [string, string][] = [
  ['Space', 'Play or pause'],
  ['Left / Right', 'Back or forward one bar (Shift: one beat)'],
  ['Home', 'Back to the start, or to the loop start'],
  ['[  and  ]', 'Set the loop start / end at the playhead'],
  ['L', 'Loop on or off'],
  ['Esc', 'Remove the loop'],
  ['-  and  =', 'Slower / faster by 5% (Shift: 1%)'],
  ['0', 'Full speed'],
  ['S', 'Snap to bars, beats or nothing'],
  ['T', 'Line the selected tab bar up with the playhead'],
  ['?', 'Show this list'],
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} className="shortcuts" onClose={onClose} onClick={(event) => event.target === ref.current && onClose()}>
      <header>
        <h2>Keyboard shortcuts</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
      </header>
      <dl>
        {SHORTCUTS.map(([keys, action]) => (
          <div key={keys}>
            <dt>{keys}</dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>
      <p className="muted">On the waveform: click to move the playhead, drag to mark a loop, double-click a bar to loop it. On the tab: click a note to jump there, drag across bars to loop them.</p>
    </dialog>
  );
}
