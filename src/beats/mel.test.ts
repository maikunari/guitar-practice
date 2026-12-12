import { describe, expect, it } from 'vitest';
import reference from './fixtures/mel-reference.json';
import { logMelSpectrogram, MEL_BINS, MEL_SAMPLE_RATE } from './mel';
import { mixToMono, resample } from './resample';

/** The same signal the reference values were computed from with torchaudio: a rising tone and a click. */
function referenceSignal(): Float32Array {
  const signal = new Float32Array(MEL_SAMPLE_RATE);
  for (let n = 0; n < signal.length; n++) {
    const t = n / MEL_SAMPLE_RATE;
    let value = 0.5 * Math.sin(2 * Math.PI * (200 + 1500 * t) * t);
    if (n >= 11025 && n < 11035) value += 0.8;
    signal[n] = value;
  }
  return signal;
}

describe('logMelSpectrogram', () => {
  it('matches the spectrogram the beat model was trained on', () => {
    const spect = logMelSpectrogram(referenceSignal());
    expect(spect.frames).toBe(reference.frames);
    for (const [frame, expected] of Object.entries(reference.rows)) {
      const row = spect.data.subarray(Number(frame) * MEL_BINS, (Number(frame) + 1) * MEL_BINS);
      for (let bin = 0; bin < MEL_BINS; bin++) {
        expect(row[bin], `frame ${frame} bin ${bin}`).toBeCloseTo(expected[bin] ?? 0, 2);
      }
    }
  });

  it('returns nothing for empty audio', () => {
    expect(logMelSpectrogram(new Float32Array(0)).frames).toBe(0);
  });
});

describe('resample', () => {
  const tone = (rate: number, hz: number, seconds: number) =>
    Float32Array.from({ length: Math.round(rate * seconds) }, (_, n) => Math.sin((2 * Math.PI * hz * n) / rate));

  it('keeps a tone below the new Nyquist frequency intact', () => {
    const out = resample(tone(48000, 440, 0.5), 48000, 22050);
    const expected = tone(22050, 440, 0.5);
    expect(out.length).toBe(11025);
    let worst = 0;
    for (let n = 500; n < out.length - 500; n++) worst = Math.max(worst, Math.abs(out[n]! - expected[n]!));
    expect(worst).toBeLessThan(0.01);
  });

  it('removes a tone above the new Nyquist frequency instead of aliasing it', () => {
    const out = resample(tone(48000, 15000, 0.5), 48000, 22050);
    let worst = 0;
    for (let n = 500; n < out.length - 500; n++) worst = Math.max(worst, Math.abs(out[n]!));
    expect(worst).toBeLessThan(0.01);
  });

  it('returns the input untouched when the rates match', () => {
    const input = tone(22050, 100, 0.1);
    expect(resample(input, 22050, 22050)).toBe(input);
  });
});

describe('mixToMono', () => {
  it('averages the channels', () => {
    expect(Array.from(mixToMono([new Float32Array([1, 0]), new Float32Array([0, 0.5])]))).toEqual([0.5, 0.25]);
    expect(mixToMono([]).length).toBe(0);
  });
});
