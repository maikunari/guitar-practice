/**
 * Plays the decoded track at any speed with the pitch kept.
 *
 * The stretch worker produces audio a little ahead of the playhead; this class
 * schedules those chunks back to back on the audio clock and works out the
 * playhead from how much has been heard. Anything that changes what should be
 * heard next (seek, speed, loop) starts a new "generation": the old audio is
 * faded out and the worker starts again from the current position.
 */
import { locate, type PathEnd, type PathSpec } from './path';
import type { FromStretchWorker, StretchQuality, ToStretchWorker } from './stretchProtocol';

export interface EngineLoop {
  /** Seconds. */
  a: number;
  b: number;
  /** Times to play the region; null repeats until stopped. */
  count: number | null;
}

export interface EngineSnapshot {
  loaded: boolean;
  playing: boolean;
  /** Set when the device could not keep up and the lighter stretcher took over. */
  quality: StretchQuality;
  error: string | null;
}

/** Audio kept scheduled ahead of the playhead, so a busy main thread does not cause gaps. */
const LOOKAHEAD_SECONDS = 1.0;
/** Asked for in one go on top of the lookahead, so the worker is not messaged for every chunk. */
const PULL_BATCH_SECONDS = 0.25;
const START_DELAY_SECONDS = 0.03;
const FADE_SECONDS = 0.012;
/** A speed or loop change while playing waits this long, so dragging a slider restarts once. */
const RESTART_DEBOUNCE_MS = 90;
/** Late chunks in one generation before falling back to the lighter stretcher. */
const UNDERRUNS_BEFORE_FALLBACK = 4;

interface Generation {
  id: number;
  spec: PathSpec;
  speed: number;
  gain: GainNode;
  nodes: Set<AudioBufferSourceNode>;
  /** Audio-clock time at which output frame 0 plays; null until the first chunk arrives. */
  anchor: number | null;
  scheduledOut: number;
  requestedOut: number;
  endOut: number | null;
  endReason: PathEnd | null;
  underruns: number;
}

export class PlaybackEngine {
  private readonly ctx: AudioContext;
  private readonly worker: Worker;
  private readonly master: GainNode;
  private readonly listeners = new Set<() => void>();
  private snapshot: EngineSnapshot = { loaded: false, playing: false, quality: 'finer', error: null };

  private totalFrames = 0;
  private channelCount = 0;
  private pausedAt = 0;
  private speed = 1;
  private loop: EngineLoop | null = null;
  private generation: Generation | null = null;
  private nextGenerationId = 1;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.worker = new Worker(new URL('./stretch.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<FromStretchWorker>) => this.onWorkerMessage(event.data);
    this.worker.onerror = (event) => this.fail(event.message || 'The time-stretcher stopped working');
  }

  // ------------------------------------------------------------------ state for the UI

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): EngineSnapshot => this.snapshot;

  private update(patch: Partial<EngineSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private fail(message: string) {
    this.stopGeneration(false);
    this.update({ playing: false, error: message });
  }

  get duration(): number {
    return this.totalFrames / this.ctx.sampleRate;
  }

  /** Playhead in seconds of the source audio, matched to what is being heard right now. */
  position(): number {
    const gen = this.generation;
    if (!gen) return this.pausedAt;
    return locate(gen.spec, this.heardOut(gen) * gen.speed).frame / this.ctx.sampleRate;
  }

  /** Which pass through the loop is playing (1-based), or 0 when not looping. */
  loopPass(): number {
    const gen = this.generation;
    return gen ? locate(gen.spec, this.heardOut(gen) * gen.speed).pass : 0;
  }

  // ------------------------------------------------------------------ controls

  /** Takes ownership of the channel data (it is moved to the worker). */
  load(channels: Float32Array[]) {
    this.stopGeneration(false);
    this.cancelRestart();
    this.totalFrames = channels[0]?.length ?? 0;
    this.channelCount = channels.length;
    this.pausedAt = 0;
    this.loop = null;
    this.send({ type: 'load', channels, sampleRate: this.ctx.sampleRate }, channels.map((c) => c.buffer));
    this.update({ loaded: this.totalFrames > 0, playing: false, quality: 'finer', error: null });
  }

  unload() {
    this.load([]);
  }

  play() {
    if (!this.snapshot.loaded || this.snapshot.playing) return;
    void this.ctx.resume();
    let from = this.pausedAt;
    const loop = this.loop;
    if (loop && (from >= loop.b - 0.01 || from >= this.duration - 0.01)) from = loop.a;
    else if (from >= this.duration - 0.01) from = 0;
    this.pausedAt = from;
    this.startGeneration(from);
    this.update({ playing: true, error: null });
  }

  pause() {
    if (!this.snapshot.playing) return;
    this.pausedAt = this.position();
    this.cancelRestart();
    this.stopGeneration(true);
    this.update({ playing: false });
  }

  toggle() {
    if (this.snapshot.playing) this.pause();
    else this.play();
  }

  seek(seconds: number) {
    const target = Math.min(this.duration, Math.max(0, seconds));
    this.pausedAt = target;
    if (this.snapshot.playing) {
      this.cancelRestart();
      this.startGeneration(target);
    }
  }

  setSpeed(speed: number) {
    if (speed === this.speed) return;
    this.speed = speed;
    this.restartSoon();
  }

  setLoop(loop: EngineLoop | null) {
    const same =
      (loop === null && this.loop === null) ||
      (loop !== null && this.loop !== null && loop.a === this.loop.a && loop.b === this.loop.b && loop.count === this.loop.count);
    if (same) return;
    this.loop = loop;
    this.restartSoon();
  }

  setVolume(volume: number) {
    this.master.gain.setTargetAtTime(Math.min(1, Math.max(0, volume)), this.ctx.currentTime, 0.01);
  }

  dispose() {
    this.stopGeneration(false);
    this.cancelRestart();
    this.worker.terminate();
    this.master.disconnect();
    this.listeners.clear();
  }

  // ------------------------------------------------------------------ generations

  private send(message: ToStretchWorker, transfer: Transferable[] = []) {
    this.worker.postMessage(message, transfer);
  }

  private cancelRestart() {
    if (this.restartTimer !== null) clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  /** Applies a changed speed or loop to audio that is already playing. */
  private restartSoon() {
    if (!this.snapshot.playing) return;
    this.cancelRestart();
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.snapshot.playing) return;
      let from = this.position();
      // A loop set somewhere else pulls the playhead into it.
      if (this.loop && (from < this.loop.a - 0.01 || from >= this.loop.b - 0.01)) from = this.loop.a;
      this.pausedAt = from;
      this.startGeneration(from);
    }, RESTART_DEBOUNCE_MS);
  }

  private startGeneration(fromSeconds: number) {
    this.stopGeneration(true);
    const rate = this.ctx.sampleRate;
    const spec: PathSpec = {
      startFrame: Math.min(this.totalFrames, Math.max(0, Math.round(fromSeconds * rate))),
      totalFrames: this.totalFrames,
      loop: this.loop
        ? { start: Math.round(this.loop.a * rate), end: Math.round(this.loop.b * rate), count: this.loop.count }
        : null,
    };
    const gain = this.ctx.createGain();
    gain.connect(this.master);
    const gen: Generation = {
      id: this.nextGenerationId++,
      spec,
      speed: this.speed,
      gain,
      nodes: new Set(),
      anchor: null,
      scheduledOut: 0,
      requestedOut: 0,
      endOut: null,
      endReason: null,
      underruns: 0,
    };
    this.generation = gen;
    this.send({ type: 'start', generation: gen.id, spec, speed: gen.speed, quality: this.snapshot.quality });
    this.maintain();
  }

  private stopGeneration(fade: boolean) {
    const gen = this.generation;
    if (!gen) return;
    this.generation = null;
    this.send({ type: 'stop' });
    const release = () => {
      for (const node of gen.nodes) {
        node.onended = null;
        try {
          node.stop();
        } catch {
          // Already stopped.
        }
        node.disconnect();
      }
      gen.nodes.clear();
      gen.gain.disconnect();
    };
    if (fade && gen.anchor !== null) {
      const now = this.ctx.currentTime;
      gen.gain.gain.cancelScheduledValues(now);
      gen.gain.gain.setValueAtTime(gen.gain.gain.value, now);
      gen.gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
      setTimeout(release, FADE_SECONDS * 1000 + 30);
    } else {
      release();
    }
  }

  /** Output frames of this generation that have reached the listener's ears. */
  private heardOut(gen: Generation): number {
    if (gen.anchor === null) return 0;
    const latency = this.ctx.outputLatency || this.ctx.baseLatency || 0;
    const frames = (this.ctx.currentTime - latency - gen.anchor) * this.ctx.sampleRate;
    return Math.min(Math.max(0, frames), gen.endOut ?? gen.scheduledOut, gen.scheduledOut);
  }

  /** Keeps the worker producing ahead of the playhead and notices when playback has run out. */
  private maintain() {
    const gen = this.generation;
    if (!gen) return;
    const rate = this.ctx.sampleRate;
    const playedOut = gen.anchor === null ? 0 : Math.max(0, (this.ctx.currentTime - gen.anchor) * rate);
    if (gen.endOut === null && playedOut + LOOKAHEAD_SECONDS * rate > gen.requestedOut) {
      gen.requestedOut = playedOut + (LOOKAHEAD_SECONDS + PULL_BATCH_SECONDS) * rate;
      this.send({ type: 'pull', generation: gen.id, upTo: gen.requestedOut });
    }
    if (gen.endOut !== null && gen.endReason !== null && this.heardOut(gen) >= gen.endOut) {
      this.finish(gen.endReason);
    }
  }

  private finish(reason: PathEnd) {
    this.stopGeneration(false);
    this.cancelRestart();
    this.pausedAt = reason === 'loop-done' && this.loop ? this.loop.a : this.duration;
    this.update({ playing: false });
  }

  private onWorkerMessage(message: FromStretchWorker) {
    switch (message.type) {
      case 'ready':
        break;
      case 'tick':
        this.maintain();
        break;
      case 'error':
        this.fail(message.message);
        break;
      case 'chunk':
        this.schedule(message);
        break;
      case 'end': {
        const gen = this.generation;
        if (gen && gen.id === message.generation) {
          gen.endOut = message.totalOut;
          gen.endReason = message.reason;
          this.maintain();
        }
        break;
      }
    }
  }

  private schedule(chunk: Extract<FromStretchWorker, { type: 'chunk' }>) {
    const gen = this.generation;
    if (!gen || gen.id !== chunk.generation || chunk.frames === 0) return;
    const rate = this.ctx.sampleRate;
    const now = this.ctx.currentTime;
    const buffer = this.ctx.createBuffer(Math.max(1, this.channelCount), chunk.frames, rate);
    chunk.channels.forEach((channel, index) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, index));

    if (gen.anchor === null) {
      gen.anchor = now + START_DELAY_SECONDS;
      gen.gain.gain.setValueAtTime(0, now);
      gen.gain.gain.linearRampToValueAtTime(1, gen.anchor + FADE_SECONDS);
    }
    let when = gen.anchor + chunk.outStart / rate;
    if (when < now + 0.003) {
      // The chunk is late: there has been a gap. Shift this generation's clock so the
      // playhead stays truthful, and give up on the heavy stretcher if it keeps happening.
      const shift = now + 0.02 - when;
      gen.anchor += shift;
      when += shift;
      gen.underruns += 1;
      if (gen.underruns >= UNDERRUNS_BEFORE_FALLBACK && this.snapshot.quality === 'finer' && gen.speed !== 1) {
        this.update({ quality: 'faster' });
        this.restartSoon();
      }
    }
    const node = this.ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(gen.gain);
    node.onended = () => {
      gen.nodes.delete(node);
      node.disconnect();
    };
    node.start(when);
    gen.nodes.add(node);
    gen.scheduledOut = chunk.outStart + chunk.frames;
    this.maintain();
  }
}
