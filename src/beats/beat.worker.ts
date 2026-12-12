/// <reference lib="webworker" />
/** Runs the beat tracker off the main thread: spectrogram, the "Beat This!" model, then beat times. */
import * as ort from 'onnxruntime-web/wasm';
import ortModuleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { analyzeBeats, type RunBeatModel } from './analyze';
import type { FromBeatWorker, ToBeatWorker } from './beatProtocol';
import { MEL_BINS } from './mel';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (message: FromBeatWorker) => scope.postMessage(message);

ort.env.wasm.wasmPaths = { mjs: ortModuleUrl, wasm: ortWasmUrl };
// Threads need a cross-origin isolated page (https or localhost); otherwise one thread is used.
ort.env.wasm.numThreads = scope.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

let session: Promise<ort.InferenceSession> | null = null;

function loadModel(): Promise<ort.InferenceSession> {
  session ??= (async () => {
    const response = await fetch(`${import.meta.env.BASE_URL}models/beat-this-small.onnx`);
    if (!response.ok) throw new Error(`Could not load the beat tracker (${response.status})`);
    return ort.InferenceSession.create(await response.arrayBuffer(), { executionProviders: ['wasm'] });
  })();
  session.catch(() => {
    session = null;
  });
  return session;
}

scope.onmessage = async (event: MessageEvent<ToBeatWorker>) => {
  const { id, mono, sampleRate } = event.data;
  try {
    const model = await loadModel();
    const runModel: RunBeatModel = async (spectrogram, frames) => {
      const out = await model.run({ spect: new ort.Tensor('float32', spectrogram, [1, frames, MEL_BINS]) });
      const beat = out.beat?.data;
      const downbeat = out.downbeat?.data;
      if (!(beat instanceof Float32Array) || !(downbeat instanceof Float32Array)) {
        throw new Error('The beat tracker returned no result');
      }
      return { beat, downbeat };
    };
    const analysis = await analyzeBeats(mono, sampleRate, runModel, (fraction) => post({ type: 'progress', id, fraction }));
    post({ type: 'done', id, analysis });
  } catch (error) {
    post({ type: 'failed', id, message: error instanceof Error ? error.message : String(error) });
  }
};
