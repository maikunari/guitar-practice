/** Audio in, beat and bar times out. The model itself is passed in so this runs in a worker or a test alike. */
import { framesToBeats, splitIntoChunks, stitch } from './frames';
import type { BeatAnalysis } from './grid';
import { logMelSpectrogram, MEL_SAMPLE_RATE } from './mel';
import { resample } from './resample';

/** Runs the beat model on one chunk of spectrogram (frames x 128) and returns a logit per frame. */
export type RunBeatModel = (
  spectrogram: Float32Array,
  frames: number,
) => Promise<{ beat: Float32Array; downbeat: Float32Array }>;

export async function analyzeBeats(
  mono: Float32Array,
  sampleRate: number,
  runModel: RunBeatModel,
  onProgress: (fraction: number) => void = () => {},
): Promise<BeatAnalysis> {
  const spect = logMelSpectrogram(resample(mono, sampleRate, MEL_SAMPLE_RATE));
  if (spect.frames === 0) return { beats: [], downbeats: [] };
  const chunks = splitIntoChunks(spect);
  const beat: { start: number; values: Float32Array }[] = [];
  const downbeat: { start: number; values: Float32Array }[] = [];
  onProgress(0.05);
  for (const [i, chunk] of chunks.entries()) {
    const result = await runModel(chunk.data, chunk.frames);
    beat.push({ start: chunk.start, values: result.beat });
    downbeat.push({ start: chunk.start, values: result.downbeat });
    onProgress(0.05 + (0.95 * (i + 1)) / chunks.length);
  }
  return framesToBeats(stitch(beat, spect.frames), stitch(downbeat, spect.frames));
}
