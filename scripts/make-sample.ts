/**
 * Builds the sample material in public/sample from one description of a short
 * original piece ("Practice Sample", written for this project, CC0):
 *
 *   practice-sample.gp    Guitar Pro 7 file (via alphaTab's exporter)
 *   practice-sample.xml   MusicXML with a tab staff
 *   practice-sample.wav   plucked-string synthesis of the same notes
 *   practice-sample.mp3   encoded from the WAV when ffmpeg is available
 *
 * Usage: npm run make-sample
 * Set FFMPEG=/path/to/ffmpeg to choose the encoder; without ffmpeg only the
 * MP3 step is skipped. The WAV is not kept in the repository.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as alphaTab from '@coderline/alphatab';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sample');

export const TEMPO = 96;
/** Silence before bar 1, so lining the tab up with the audio is a real step. */
export const LEAD_IN_SECONDS = 1.2;
const SAMPLE_RATE = 44100;

/** Open string MIDI notes, string 1 (high E) to string 6 (low E). */
const OPEN = [64, 59, 55, 50, 45, 40];

const midiOf = (n: TabNote): number => (OPEN[n.string - 1] ?? 0) + n.fret;

interface TabNote {
  /** 1 = high E, 6 = low E. */
  string: number;
  fret: number;
}

interface TabBeat {
  /** 1 = whole note, 2 = half, 4 = quarter, 8 = eighth. */
  duration: 1 | 2 | 4 | 8;
  notes: TabNote[];
}

type ChordName = 'Em' | 'C' | 'G' | 'D' | 'Am';

/** Fret per string for each chord, string 1 first; null = not played. */
const CHORDS: Record<ChordName, { frets: (number | null)[]; bass: number }> = {
  Em: { frets: [0, 0, 0, 2, 2, 0], bass: 6 },
  C: { frets: [0, 1, 0, 2, 3, null], bass: 5 },
  G: { frets: [3, 0, 0, 0, 2, 3], bass: 6 },
  D: { frets: [2, 3, 2, 0, null, null], bass: 4 },
  Am: { frets: [0, 1, 2, 2, 0, null], bass: 5 },
};

const note = (chord: ChordName, string: number): TabNote => ({ string, fret: CHORDS[chord].frets[string - 1] ?? 0 });

/** One bar of eighth notes: bass on one, then an arpeggio over the top three strings. */
function arpeggio(chord: ChordName, { accent = false, melody = null }: { accent?: boolean; melody?: (number | null)[] | null } = {}): TabBeat[] {
  const { bass } = CHORDS[chord];
  const order = [bass, 3, 2, 3, 1, 3, 2, 3];
  return order.map((string, i) => {
    const notes = [note(chord, string)];
    if (i === 0 && accent) notes.push(note(chord, 1));
    const melodyFret = melody?.[i];
    if (melodyFret !== undefined && melodyFret !== null) notes[0] = { string: 1, fret: melodyFret };
    return { duration: 8, notes };
  });
}

function strum(chord: ChordName, duration: TabBeat['duration']): TabBeat {
  const notes: TabNote[] = [];
  CHORDS[chord].frets.forEach((fret, i) => {
    if (fret !== null) notes.push({ string: i + 1, fret });
  });
  return { duration, notes };
}

/** The piece: 16 bars of 4/4. */
export const BARS: TabBeat[][] = [
  // A: plain arpeggios
  arpeggio('Em'),
  arpeggio('C'),
  arpeggio('G'),
  arpeggio('D'),
  // A': the same with the top string ringing on beat one
  arpeggio('Em', { accent: true }),
  arpeggio('C', { accent: true }),
  arpeggio('G', { accent: true }),
  arpeggio('D', { accent: true }),
  // B: a melody on string 1 over new chords
  arpeggio('Am', { accent: true, melody: [null, null, null, null, 0, null, 1, null] }),
  arpeggio('Em', { accent: true, melody: [null, null, null, null, 3, null, 0, null] }),
  arpeggio('C', { accent: true, melody: [null, null, null, null, 3, null, 1, null] }),
  arpeggio('D', { accent: true, melody: [null, null, null, null, 2, null, 5, null] }),
  // A'' and the ending
  arpeggio('Em', { accent: true, melody: [null, null, null, null, 7, null, 5, null] }),
  arpeggio('C', { accent: true, melody: [null, null, null, null, 3, null, 0, null] }),
  [strum('D', 2), strum('D', 2)],
  [strum('Em', 1)],
];

// ---------------------------------------------------------------- alphaTex / Guitar Pro

function toAlphaTex(): string {
  const bars = BARS.map((bar) =>
    bar
      .map(({ duration, notes }) => {
        const body = notes.map((n) => `${n.fret}.${n.string}`).join(' ');
        return notes.length > 1 ? `(${body}).${duration}` : `${body}.${duration}`;
      })
      .join(' '),
  );
  return [
    '\\title "Practice Sample"',
    '\\subtitle "Written for the guitar practice player (CC0)"',
    `\\tempo ${TEMPO}`,
    '.',
    '\\track "Guitar"',
    '\\staff {score tabs}',
    '\\tuning E4 B3 G3 D3 A2 E2',
    '\\ks G',
    '\\ts 4 4',
    bars.join(' |\n'),
  ].join('\n');
}

function writeGuitarPro(): number {
  const settings = new alphaTab.Settings();
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(toAlphaTex(), settings);
  const score = importer.readScore();
  const bytes = new alphaTab.exporter.Gp7Exporter().export(score, settings);
  writeFileSync(join(outDir, 'practice-sample.gp'), bytes);
  return score.masterBars.length;
}

// ---------------------------------------------------------------- MusicXML

const STEPS = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
const ALTERS = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const DIVISIONS = 2; // per quarter note
const TYPES: Record<TabBeat['duration'], string> = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth' };

function pitchXml(midi: number): string {
  const pc = midi % 12;
  const alter = ALTERS[pc] ? `<alter>${ALTERS[pc]}</alter>` : '';
  return `<pitch><step>${STEPS[pc]}</step>${alter}<octave>${Math.floor(midi / 12) - 1}</octave></pitch>`;
}

function toMusicXml(): string {
  const measures = BARS.map((bar, i) => {
    const attributes =
      i === 0
        ? `<attributes><divisions>${DIVISIONS}</divisions><key><fifths>1</fifths></key>` +
          '<time><beats>4</beats><beat-type>4</beat-type></time>' +
          '<clef><sign>TAB</sign><line>5</line></clef>' +
          '<staff-details><staff-lines>6</staff-lines>' +
          OPEN.map((midi, s) => {
            const pc = midi % 12;
            return `<staff-tuning line="${6 - s}"><tuning-step>${STEPS[pc]}</tuning-step><tuning-octave>${Math.floor(midi / 12) - 1}</tuning-octave></staff-tuning>`;
          })
            .reverse()
            .join('') +
          '</staff-details>' +
          // Guitar music is written an octave above where it sounds.
          '<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose></attributes>' +
          `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${TEMPO}</per-minute></metronome></direction-type><sound tempo="${TEMPO}"/></direction>`
        : '';
    const notes = bar
      .map(({ duration, notes: chord }) =>
        chord
          .map((n, k) => {
            const written = midiOf(n) + 12;
            return (
              `<note>${k > 0 ? '<chord/>' : ''}${pitchXml(written)}<duration>${(4 / duration) * DIVISIONS}</duration>` +
              `<voice>1</voice><type>${TYPES[duration]}</type>` +
              `<notations><technical><string>${n.string}</string><fret>${n.fret}</fret></technical></notations></note>`
            );
          })
          .join(''),
      )
      .join('');
    return `<measure number="${i + 1}">${attributes}${notes}</measure>`;
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n' +
    '<score-partwise version="3.1"><work><work-title>Practice Sample</work-title></work>' +
    '<identification><rights>CC0</rights></identification>' +
    '<part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>' +
    `<part id="P1">${measures.join('')}</part></score-partwise>\n`
  );
}

// ---------------------------------------------------------------- audio

/** Every note with its start time in seconds from bar 1. */
export interface NoteEvent {
  /** Seconds from the start of bar 1. */
  time: number;
  string: number;
  midi: number;
}

export function noteEvents(): { events: NoteEvent[]; length: number } {
  const quarter = 60 / TEMPO;
  const events: NoteEvent[] = [];
  let t = 0;
  for (const bar of BARS) {
    for (const { duration, notes } of bar) {
      // A strummed chord is spread over a few milliseconds, low strings first.
      const ordered = [...notes].sort((a, b) => b.string - a.string);
      ordered.forEach((n, k) => {
        events.push({ time: t + (notes.length > 2 ? k * 0.012 : 0), string: n.string, midi: midiOf(n) });
      });
      t += (4 / duration) * quarter;
    }
  }
  return { events, length: t };
}

/** Deterministic noise so the file is identical on every run. */
function makeRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff - 0.5;
  };
}

/** Karplus-Strong plucked string, one voice per guitar string so a new note damps the old one. */
export function synthesize(): { left: Float32Array; right: Float32Array; sampleRate: number } {
  const { events, length } = noteEvents();
  const total = Math.ceil((LEAD_IN_SECONDS + length + 2.5) * SAMPLE_RATE);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const random = makeRandom(20261212);

  for (let string = 1; string <= 6; string++) {
    const mine = events.filter((e) => e.string === string).sort((a, b) => a.time - b.time);
    const pan = 0.5 + (string - 3.5) * 0.07;
    mine.forEach((event, index) => {
      const start = Math.round((LEAD_IN_SECONDS + event.time) * SAMPLE_RATE);
      const next = mine[index + 1];
      const end = next ? Math.round((LEAD_IN_SECONDS + next.time) * SAMPLE_RATE) : total;
      const freq = 440 * 2 ** ((event.midi - 69) / 12);
      const period = SAMPLE_RATE / freq;
      const size = Math.floor(period);
      const frac = period - size;
      const line = new Float32Array(size + 1);
      // Excite with noise, then comb it as if plucked a fifth of the way along the string.
      for (let i = 0; i <= size; i++) line[i] = random();
      const pick = Math.max(1, Math.round(size * 0.2));
      for (let i = size; i >= pick; i--) line[i] -= line[i - pick];
      let smooth = 0;
      for (let i = 0; i <= size; i++) {
        smooth += 0.45 * (line[i] - smooth);
        line[i] = smooth;
      }
      const damping = string >= 4 ? 0.9965 : 0.9975;
      const gain = string >= 4 ? 0.5 : 0.42;
      let pos = 0;
      let previous = 0;
      for (let n = start; n < end && n < total; n++) {
        const a = line[pos];
        const b = line[(pos + 1) % (size + 1)];
        const out = a + (b - a) * frac;
        const filtered = damping * 0.5 * (out + previous);
        previous = out;
        line[pos] = filtered;
        pos = (pos + 1) % (size + 1);
        // Short fades stop clicks where a string is re-plucked.
        const fadeIn = Math.min(1, (n - start) / 40);
        const fadeOut = Math.min(1, (end - n) / 200);
        const v = out * gain * fadeIn * fadeOut;
        left[n] += v * (1 - pan);
        right[n] += v * pan;
      }
    });
  }

  let peak = 0;
  for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const scale = 0.89 / peak;
  const fadeStart = total - Math.round(1.2 * SAMPLE_RATE);
  for (let i = 0; i < total; i++) {
    const fade = i > fadeStart ? 1 - (i - fadeStart) / (total - fadeStart) : 1;
    left[i] *= scale * fade;
    right[i] *= scale * fade;
  }
  return { left, right, sampleRate: SAMPLE_RATE };
}

function wavBytes({ left, right }: { left: Float32Array; right: Float32Array }): Buffer {
  const frames = left.length;
  const buffer = Buffer.alloc(44 + frames * 4);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + frames * 4, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(2, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 4, 28);
  buffer.writeUInt16LE(4, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), 44 + i * 4);
    buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), 46 + i * 4);
  }
  return buffer;
}

// ---------------------------------------------------------------- main

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(outDir, { recursive: true });
  const bars = writeGuitarPro();
  writeFileSync(join(outDir, 'practice-sample.xml'), toMusicXml());
  const wavPath = join(outDir, 'practice-sample.wav');
  writeFileSync(wavPath, wavBytes(synthesize()));
  console.log(`Wrote ${bars} bars: practice-sample.gp, practice-sample.xml, practice-sample.wav`);

  const ffmpeg = process.env.FFMPEG || 'ffmpeg';
  const mp3Path = join(outDir, 'practice-sample.mp3');
  const encoded = spawnSync(
    ffmpeg,
    ['-y', '-loglevel', 'error', '-i', wavPath, '-c:a', 'libmp3lame', '-q:a', '4', '-map_metadata', '-1',
      '-metadata', 'title=Practice Sample', '-metadata', 'copyright=CC0', mp3Path],
    { stdio: 'inherit' },
  );
  if (encoded.status === 0) {
    console.log('Wrote practice-sample.mp3');
    if (!process.env.KEEP_WAV) rmSync(wavPath);
  } else {
    console.log('ffmpeg not available: kept practice-sample.wav, practice-sample.mp3 not rebuilt');
  }
}
