import { describe, expect, it } from 'vitest';
import { fileKind } from './files';
import { fingerprint } from './fingerprint';
import { formatFileSize, formatPercent, formatTime } from './format';

describe('formatTime', () => {
  it('formats minutes, seconds and tenths', () => {
    expect(formatTime(0)).toBe('0:00.0');
    expect(formatTime(83.45)).toBe('1:23.5');
    expect(formatTime(59.96)).toBe('1:00.0');
    expect(formatTime(605, 0)).toBe('10:05');
  });

  it('never shows negative or invalid times', () => {
    expect(formatTime(-2)).toBe('0:00.0');
    expect(formatTime(Number.NaN)).toBe('0:00.0');
  });
});

describe('other formats', () => {
  it('formats speed and size', () => {
    expect(formatPercent(0.75)).toBe('75%');
    expect(formatFileSize(300)).toBe('1 KB');
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});

describe('fingerprint', () => {
  it('is the same for the same bytes and differs when one byte changes', () => {
    const a = new Uint8Array([1, 2, 3, 4, 5]);
    const b = new Uint8Array([1, 2, 3, 4, 6]);
    expect(fingerprint(a)).toBe(fingerprint(new Uint8Array(a)));
    expect(fingerprint(a)).not.toBe(fingerprint(b));
  });

  it('differs for files of different length with the same prefix', () => {
    expect(fingerprint(new Uint8Array(3))).not.toBe(fingerprint(new Uint8Array(4)));
  });
});

describe('fileKind', () => {
  it('recognises tab files by extension, whatever the case', () => {
    expect(fileKind('Song.GP5')).toBe('tab');
    expect(fileKind('song.musicxml')).toBe('tab');
    expect(fileKind('song.xml', 'text/xml')).toBe('tab');
  });

  it('recognises audio by extension or MIME type', () => {
    expect(fileKind('take 3.m4a')).toBe('audio');
    expect(fileKind('recording', 'audio/mpeg')).toBe('audio');
  });

  it('does not guess for anything else', () => {
    expect(fileKind('notes.txt', 'text/plain')).toBe('unknown');
    expect(fileKind('noextension')).toBe('unknown');
  });
});
