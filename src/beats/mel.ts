/**
 * Log-mel spectrogram matching the one the "Beat This!" model was trained on
 * (torchaudio MelSpectrogram: 22.05 kHz, 1024-point FFT, hop 441, 128 Slaney
 * mel bands from 30 Hz to 11 kHz, magnitude scaled by 1/sqrt(1024), then
 * log(1 + 1000 x)). The model's accuracy depends on these matching exactly.
 */

export const MEL_SAMPLE_RATE = 22050;
export const MEL_BINS = 128;
/** Spectrogram frames per second. */
export const FRAME_RATE = 50;

const N_FFT = 1024;
const HOP = 441;
const F_MIN = 30;
const F_MAX = 11000;
const LOG_MULTIPLIER = 1000;

export interface Spectrogram {
  /** Row-major: frames x MEL_BINS. */
  data: Float32Array;
  frames: number;
}

function hzToMel(hz: number): number {
  const linear = 200 / 3;
  const breakHz = 1000;
  const logStep = Math.log(6.4) / 27;
  return hz < breakHz ? hz / linear : breakHz / linear + Math.log(hz / breakHz) / logStep;
}

function melToHz(mel: number): number {
  const linear = 200 / 3;
  const breakMel = 1000 / linear;
  const logStep = Math.log(6.4) / 27;
  return mel < breakMel ? mel * linear : 1000 * Math.exp(logStep * (mel - breakMel));
}

interface MelFilter {
  first: number;
  weights: Float32Array;
}

function buildMelFilters(): MelFilter[] {
  const bins = N_FFT / 2 + 1;
  const melMin = hzToMel(F_MIN);
  const melMax = hzToMel(F_MAX);
  const points = Array.from({ length: MEL_BINS + 2 }, (_, i) => melToHz(melMin + ((melMax - melMin) * i) / (MEL_BINS + 1)));
  const filters: MelFilter[] = [];
  for (let m = 0; m < MEL_BINS; m++) {
    const lower = points[m] ?? 0;
    const centre = points[m + 1] ?? 0;
    const upper = points[m + 2] ?? 0;
    const weights: number[] = [];
    let first = -1;
    for (let k = 0; k < bins; k++) {
      const hz = (k * MEL_SAMPLE_RATE) / N_FFT;
      const weight = Math.max(0, Math.min((hz - lower) / (centre - lower), (upper - hz) / (upper - centre)));
      if (weight > 0) {
        if (first < 0) first = k;
        weights[k - first] = weight;
      }
    }
    filters.push({ first: Math.max(0, first), weights: Float32Array.from(weights, (w) => w ?? 0) });
  }
  return filters;
}

/** In-place radix-2 FFT of N_FFT points. */
function makeFft() {
  const n = N_FFT;
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  const reverse = new Uint16Array(n);
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    reverse[i] = r;
  }
  return (re: Float64Array, im: Float64Array) => {
    for (let i = 0; i < n; i++) {
      const j = reverse[i] ?? 0;
      if (j > i) {
        const tr = re[i] ?? 0;
        re[i] = re[j] ?? 0;
        re[j] = tr;
        const ti = im[i] ?? 0;
        im[i] = im[j] ?? 0;
        im[j] = ti;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const stride = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * stride] ?? 0;
          const wi = -(sin[k * stride] ?? 0);
          const a = start + k;
          const b = a + half;
          const xr = (re[b] ?? 0) * wr - (im[b] ?? 0) * wi;
          const xi = (re[b] ?? 0) * wi + (im[b] ?? 0) * wr;
          re[b] = (re[a] ?? 0) - xr;
          im[b] = (im[a] ?? 0) - xi;
          re[a] = (re[a] ?? 0) + xr;
          im[a] = (im[a] ?? 0) + xi;
        }
      }
    }
  };
}

/** `signal` must be mono at MEL_SAMPLE_RATE. */
export function logMelSpectrogram(signal: Float32Array): Spectrogram {
  const filters = buildMelFilters();
  const fft = makeFft();
  const window = Float64Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT));
  const frames = signal.length === 0 ? 0 : 1 + Math.floor(signal.length / HOP);
  const data = new Float32Array(frames * MEL_BINS);
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const magnitude = new Float64Array(N_FFT / 2 + 1);
  const norm = 1 / Math.sqrt(N_FFT);
  const half = N_FFT / 2;
  const last = signal.length - 1;

  for (let f = 0; f < frames; f++) {
    const centre = f * HOP;
    for (let i = 0; i < N_FFT; i++) {
      // Frames are centred on their time; the ends of the signal are mirrored.
      let index = centre - half + i;
      if (index < 0) index = -index;
      if (index > last) index = 2 * last - index;
      const sample = index >= 0 && index <= last ? (signal[index] ?? 0) : 0;
      re[i] = sample * (window[i] ?? 0);
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k <= half; k++) magnitude[k] = Math.hypot(re[k] ?? 0, im[k] ?? 0) * norm;
    for (let m = 0; m < MEL_BINS; m++) {
      const filter = filters[m];
      if (!filter) continue;
      let sum = 0;
      for (let k = 0; k < filter.weights.length; k++) sum += (magnitude[filter.first + k] ?? 0) * (filter.weights[k] ?? 0);
      data[f * MEL_BINS + m] = Math.log1p(LOG_MULTIPLIER * sum);
    }
  }
  return { data, frames };
}
