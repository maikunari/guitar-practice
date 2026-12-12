/**
 * Band-limited resampling (windowed sinc) of a mono signal, used to bring any
 * recording to the 22.05 kHz the beat tracker was trained on.
 */

const HALF_WIDTH = 16; // zero crossings on each side
const PHASES = 512;

function kaiserWindow(x: number, beta: number): number {
  // x in [-1, 1]
  const besselI0 = (v: number) => {
    let sum = 1;
    let term = 1;
    for (let k = 1; k < 25; k++) {
      term *= (v / (2 * k)) ** 2;
      sum += term;
    }
    return sum;
  };
  return besselI0(beta * Math.sqrt(Math.max(0, 1 - x * x))) / besselI0(beta);
}

export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = toRate / fromRate;
  // When going down, the filter has to cut at the new Nyquist frequency.
  const cutoff = Math.min(1, ratio) * 0.96;
  const taps = Math.ceil(HALF_WIDTH / cutoff);
  const width = taps * 2 + 1;

  // table[p][k] is the filter weight for the input sample k - taps away, at sub-sample phase p.
  const table = new Float32Array((PHASES + 1) * width);
  for (let p = 0; p <= PHASES; p++) {
    const fraction = p / PHASES;
    for (let k = 0; k < width; k++) {
      const distance = k - taps - fraction;
      const x = distance * cutoff;
      const sinc = Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      table[p * width + k] = cutoff * sinc * kaiserWindow(distance / (taps + 1), 8.6);
    }
  }

  const outLength = Math.floor(input.length * ratio);
  const output = new Float32Array(outLength);
  const step = fromRate / toRate;
  for (let n = 0; n < outLength; n++) {
    const position = n * step;
    const base = Math.floor(position);
    const phase = Math.round((position - base) * PHASES);
    const row = phase * width;
    let sum = 0;
    const from = Math.max(0, taps - base);
    const to = Math.min(width, input.length - base + taps);
    for (let k = from; k < to; k++) {
      sum += (input[base + k - taps] ?? 0) * (table[row + k] ?? 0);
    }
    output[n] = sum;
  }
  return output;
}

/** Averages the channels into one. */
export function mixToMono(channels: Float32Array[]): Float32Array {
  const first = channels[0];
  if (!first) return new Float32Array(0);
  if (channels.length === 1) return first;
  const mono = new Float32Array(first.length);
  for (const channel of channels) {
    for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] ?? 0) + (channel[i] ?? 0);
  }
  const scale = 1 / channels.length;
  for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] ?? 0) * scale;
  return mono;
}
