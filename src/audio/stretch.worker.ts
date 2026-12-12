/// <reference lib="webworker" />
/**
 * Time-stretches the track with Rubber Band and hands the result to the main
 * thread in small chunks, a little ahead of where playback is.
 *
 * The worker holds the whole decoded track. For each "generation" (one
 * uninterrupted stretch of playback at one speed) it reads source frames along
 * the playback route (see path.ts), so a loop is fed through the stretcher as
 * continuous audio and repeats without a seam.
 */
import { RubberBandInterface, RubberBandOption } from 'rubberband-wasm';
import wasmUrl from 'rubberband-wasm/dist/rubberband.wasm?url';
import { locate, pathLength, sourceRanges, type PathSpec } from './path';
import type { FromStretchWorker, StretchQuality, ToStretchWorker } from './stretchProtocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (message: FromStretchWorker, transfer: Transferable[] = []) => scope.postMessage(message, transfer);

/** Output frames per chunk sent to the main thread (about 46 ms at 44.1 kHz). */
const CHUNK_FRAMES = 2048;
/** Source frames fed to the stretcher at a time. */
const FEED_FRAMES = 1024;
const TICK_MS = 25;

interface Stretcher {
  state: number;
  channels: number;
  quality: StretchQuality;
  channelPointers: number;
  buffers: number[];
}

interface Generation {
  id: number;
  spec: PathSpec;
  speed: number;
  /** Source frames along the route, Infinity for a continuous loop. */
  length: number;
  /** Output frames the whole route produces, Infinity for a continuous loop. */
  expectedOut: number;
  fed: number;
  inputDone: boolean;
  produced: number;
  toDrop: number;
  target: number;
  finished: boolean;
  /** Null at normal speed, where the audio is passed through untouched. */
  stretcher: Stretcher | null;
}

let rubberBand: RubberBandInterface | null = null;
let source: Float32Array[] = [];
let sampleRate = 44100;
let stretcher: Stretcher | null = null;
let generation: Generation | null = null;
let pumpScheduled = false;
let ticker: ReturnType<typeof setInterval> | null = null;

const ready = (async () => {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`Could not load the time-stretcher (${response.status})`);
  rubberBand = await RubberBandInterface.initialize(await WebAssembly.compile(await response.arrayBuffer()));
  post({ type: 'ready' });
})();
ready.catch((error: unknown) => post({ type: 'error', message: error instanceof Error ? error.message : String(error) }));

function releaseStretcher() {
  if (!rubberBand || !stretcher) return;
  rubberBand.rubberband_delete(stretcher.state);
  for (const buffer of stretcher.buffers) rubberBand.free(buffer);
  rubberBand.free(stretcher.channelPointers);
  stretcher = null;
}

function stretcherFor(channels: number, quality: StretchQuality, ratio: number): Stretcher {
  const rb = rubberBand;
  if (!rb) throw new Error('The time-stretcher is not ready');
  if (stretcher && stretcher.channels === channels && stretcher.quality === quality) {
    rb.rubberband_reset(stretcher.state);
    rb.rubberband_set_time_ratio(stretcher.state, ratio);
    return stretcher;
  }
  releaseStretcher();
  const options =
    RubberBandOption.RubberBandOptionProcessRealTime |
    RubberBandOption.RubberBandOptionChannelsTogether |
    (quality === 'finer' ? RubberBandOption.RubberBandOptionEngineFiner : RubberBandOption.RubberBandOptionEngineFaster);
  const state = rb.rubberband_new(sampleRate, channels, options, ratio, 1);
  rb.rubberband_set_max_process_size(state, CHUNK_FRAMES);
  const channelPointers = rb.malloc(channels * 4);
  const buffers: number[] = [];
  for (let c = 0; c < channels; c++) {
    const buffer = rb.malloc(CHUNK_FRAMES * 4);
    buffers.push(buffer);
    rb.memWritePtr(channelPointers + c * 4, buffer);
  }
  stretcher = { state, channels, quality, channelPointers, buffers };
  return stretcher;
}

function start(id: number, spec: PathSpec, speed: number, quality: StretchQuality) {
  const length = pathLength(spec);
  const next: Generation = {
    id,
    spec,
    speed,
    length,
    expectedOut: Number.isFinite(length) ? Math.round(length / speed) : Infinity,
    fed: 0,
    inputDone: false,
    produced: 0,
    toDrop: 0,
    target: 0,
    finished: false,
    stretcher: null,
  };
  if (speed !== 1 && source.length > 0) {
    const rb = rubberBand;
    if (!rb) throw new Error('The time-stretcher is not ready');
    const active = stretcherFor(source.length, quality, 1 / speed);
    // In real-time mode the stretcher wants some silence first, and its first output is that
    // silence: feed it, then throw the same amount of output away so timing starts at zero.
    const pad = rb.rubberband_get_preferred_start_pad(active.state);
    next.toDrop = rb.rubberband_get_start_delay(active.state);
    const silence = new Float32Array(Math.min(pad, CHUNK_FRAMES));
    for (let left = pad; left > 0; left -= silence.length) {
      const count = Math.min(left, silence.length);
      for (const buffer of active.buffers) rb.memWrite(buffer, silence.subarray(0, count));
      rb.rubberband_process(active.state, active.channelPointers, count, 0);
    }
    next.stretcher = active;
  }
  generation = next;
  if (ticker === null) ticker = setInterval(() => post({ type: 'tick' }), TICK_MS);
}

function stop() {
  generation = null;
  if (ticker !== null) clearInterval(ticker);
  ticker = null;
}

/** Copies the next source frames along the route into the stretcher's input buffers. */
function feed(gen: Generation, active: Stretcher) {
  const rb = rubberBand;
  if (!rb) return;
  const ranges = sourceRanges(gen.spec, gen.fed, FEED_FRAMES);
  let count = 0;
  for (const range of ranges) {
    for (let c = 0; c < active.channels; c++) {
      rb.memWrite(active.buffers[c] + count * 4, source[c].subarray(range.start, range.end));
    }
    count += range.end - range.start;
  }
  gen.fed += count;
  gen.inputDone = gen.fed >= gen.length || count === 0;
  rb.rubberband_process(active.state, active.channelPointers, count, gen.inputDone ? 1 : 0);
}

/** Fills `out` with up to CHUNK_FRAMES stretched frames; returns how many. */
function stretchChunk(gen: Generation, active: Stretcher, out: Float32Array[]): number {
  const rb = rubberBand;
  if (!rb) return 0;
  let filled = 0;
  while (filled < CHUNK_FRAMES) {
    const room = Math.min(CHUNK_FRAMES - filled, gen.expectedOut - gen.produced - filled);
    if (room <= 0) {
      gen.finished = true;
      break;
    }
    const available = rb.rubberband_available(active.state);
    if (available > 0) {
      if (gen.toDrop > 0) {
        gen.toDrop -= rb.rubberband_retrieve(active.state, active.channelPointers, Math.min(available, gen.toDrop, CHUNK_FRAMES));
        continue;
      }
      const got = rb.rubberband_retrieve(active.state, active.channelPointers, Math.min(available, room));
      for (let c = 0; c < active.channels; c++) out[c].set(rb.memReadF32(active.buffers[c], got), filled);
      filled += got;
    } else if (gen.inputDone) {
      gen.finished = true;
      break;
    } else {
      feed(gen, active);
    }
  }
  return filled;
}

/** At normal speed the source is copied straight through, bit for bit. */
function copyChunk(gen: Generation, out: Float32Array[]): number {
  let filled = 0;
  for (const range of sourceRanges(gen.spec, gen.produced, CHUNK_FRAMES)) {
    for (let c = 0; c < out.length; c++) out[c].set(source[c].subarray(range.start, range.end), filled);
    filled += range.end - range.start;
  }
  if (gen.produced + filled >= gen.length || filled === 0) gen.finished = true;
  return filled;
}

function pump() {
  pumpScheduled = false;
  const gen = generation;
  if (!gen || gen.finished || gen.produced >= gen.target) return;

  const out = source.map(() => new Float32Array(CHUNK_FRAMES));
  const frames = gen.stretcher ? stretchChunk(gen, gen.stretcher, out) : copyChunk(gen, out);
  if (frames > 0) {
    const channels = out.map((channel) => (frames === CHUNK_FRAMES ? channel : channel.slice(0, frames)));
    post(
      { type: 'chunk', generation: gen.id, outStart: gen.produced, frames, channels },
      channels.map((channel) => channel.buffer),
    );
    gen.produced += frames;
  }
  if (gen.finished) {
    const reason = locate(gen.spec, gen.length).ended ?? 'track-end';
    post({ type: 'end', generation: gen.id, totalOut: gen.produced, reason });
    return;
  }
  schedulePump();
}

/** One chunk per task, so a newer "start" or "stop" is handled between chunks. */
function schedulePump() {
  if (pumpScheduled) return;
  pumpScheduled = true;
  setTimeout(pump, 0);
}

scope.onmessage = (event: MessageEvent<ToStretchWorker>) => {
  const message = event.data;
  void ready.then(() => {
    try {
      switch (message.type) {
        case 'load':
          stop();
          releaseStretcher();
          source = message.channels;
          sampleRate = message.sampleRate;
          break;
        case 'start':
          start(message.generation, message.spec, message.speed, message.quality);
          break;
        case 'pull':
          if (generation && generation.id === message.generation) {
            generation.target = Math.max(generation.target, message.upTo);
            schedulePump();
          }
          break;
        case 'stop':
          stop();
          break;
      }
    } catch (error) {
      post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  });
};
