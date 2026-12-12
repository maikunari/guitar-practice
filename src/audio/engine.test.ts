import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToStretchWorker } from './stretchProtocol';

const RATE = 1000;
const posted: ToStretchWorker[] = [];

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(message: ToStretchWorker) {
    posted.push(message);
  }
  terminate() {}
}

function fakeParam() {
  return { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} };
}

function fakeContext() {
  return {
    currentTime: 0,
    sampleRate: RATE,
    outputLatency: 0,
    baseLatency: 0,
    destination: {},
    resume: () => Promise.resolve(),
    createGain: () => ({ gain: fakeParam(), connect() {}, disconnect() {} }),
    createBuffer: () => ({ copyToChannel() {} }),
    createBufferSource: () => ({ buffer: null, onended: null, connect() {}, disconnect() {}, start() {}, stop() {} }),
  };
}

function lastStart() {
  const starts = posted.filter((m): m is Extract<ToStretchWorker, { type: 'start' }> => m.type === 'start');
  return starts[starts.length - 1];
}

describe('PlaybackEngine stretcher quality', () => {
  beforeEach(() => {
    posted.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('falls back to the lighter stretcher for one recording only', async () => {
    const { PlaybackEngine } = await import('./engine');
    const ctx = fakeContext();
    const engine = new PlaybackEngine(ctx as unknown as AudioContext);
    const worker = (engine as unknown as { worker: FakeWorker }).worker;
    const deliver = (generation: number, outStart: number) =>
      worker.onmessage?.({
        data: { type: 'chunk', generation, outStart, frames: 10, channels: [new Float32Array(10)] },
      } as MessageEvent);

    engine.load([new Float32Array(10 * RATE)]);
    engine.setSpeed(0.5);
    engine.play();
    const first = lastStart();
    expect(first?.quality).toBe('finer');
    deliver(first!.generation, 0);
    for (let i = 1; i <= 4; i++) {
      ctx.currentTime += 5;
      deliver(first!.generation, i * 10);
    }
    expect(engine.getSnapshot().quality).toBe('faster');

    engine.load([new Float32Array(10 * RATE)]);
    expect(engine.getSnapshot().quality).toBe('finer');
    engine.play();
    expect(lastStart()?.quality).toBe('finer');
    engine.dispose();
  });
});
