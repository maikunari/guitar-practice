import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as ort from 'onnxruntime-web';
import { describe, expect, it } from 'vitest';
import { LEAD_IN_SECONDS, synthesize, TEMPO } from '../../scripts/make-sample.ts';
import { analyzeBeats, type RunBeatModel } from './analyze';
import { buildGrid } from './grid';
import { MEL_BINS } from './mel';
import { mixToMono } from './resample';

const modelPath = fileURLToPath(new URL('../../public/models/beat-this-small.onnx', import.meta.url));

describe('beat tracking, end to end', () => {
  it('finds the beats and all sixteen bar lines of the sample piece', async () => {
    const session = await ort.InferenceSession.create(readFileSync(modelPath));
    const runModel: RunBeatModel = async (spectrogram, frames) => {
      const out = await session.run({ spect: new ort.Tensor('float32', spectrogram, [1, frames, MEL_BINS]) });
      return { beat: out.beat!.data as Float32Array, downbeat: out.downbeat!.data as Float32Array };
    };

    const { left, right, sampleRate } = synthesize();
    const progress: number[] = [];
    const analysis = await analyzeBeats(mixToMono([left, right]), sampleRate, runModel, (p) => progress.push(p));
    const grid = buildGrid(analysis);

    const barSeconds = (4 * 60) / TEMPO;
    const expectedBars = Array.from({ length: 16 }, (_, i) => LEAD_IN_SECONDS + i * barSeconds);
    expect(grid.bars).toHaveLength(16);
    grid.bars.forEach((bar, i) => expect(Math.abs(bar - expectedBars[i]!)).toBeLessThan(0.04));
    expect(grid.beatsPerBar).toBe(4);
    expect(grid.bpm).toBeGreaterThan(TEMPO - 2);
    expect(grid.bpm).toBeLessThan(TEMPO + 2);
    expect(progress.at(-1)).toBe(1);
  }, 60_000);

  it('returns no beats for empty audio without running the model', async () => {
    const neverCalled: RunBeatModel = async () => {
      throw new Error('model should not run');
    };
    expect(await analyzeBeats(new Float32Array(0), 44100, neverCalled)).toEqual({ beats: [], downbeats: [] });
  });
});
