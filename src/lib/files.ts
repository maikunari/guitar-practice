export type FileKind = 'audio' | 'tab' | 'unknown';

const TAB_EXTENSIONS = ['gp', 'gp3', 'gp4', 'gp5', 'gpx', 'gp7', 'xml', 'musicxml', 'mxl'];
const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg', 'oga', 'opus', 'mp4', 'webm', 'aif', 'aiff'];

export const AUDIO_ACCEPT = 'audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aac';
export const TAB_ACCEPT = TAB_EXTENSIONS.map((ext) => `.${ext}`).join(',');

/** Decides what a dropped or picked file is from its name, falling back to its MIME type. */
export function fileKind(name: string, mimeType = ''): FileKind {
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  if (TAB_EXTENSIONS.includes(extension)) return 'tab';
  if (AUDIO_EXTENSIONS.includes(extension) || mimeType.startsWith('audio/')) return 'audio';
  return 'unknown';
}
