/** 83.45 -> "1:23.4"; used for every time shown in the player. */
export function formatTime(seconds: number, decimals = 1): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const factor = 10 ** decimals;
  const rounded = Math.round(safe * factor) / factor;
  const minutes = Math.floor(rounded / 60);
  const rest = rounded - minutes * 60;
  const whole = Math.floor(rest);
  const head = `${minutes}:${String(whole).padStart(2, '0')}`;
  if (decimals <= 0) return head;
  const fraction = Math.round((rest - whole) * factor);
  return `${head}.${String(fraction).padStart(decimals, '0')}`;
}

export function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
