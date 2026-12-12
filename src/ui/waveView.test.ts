import { describe, expect, it } from 'vitest';
import { clampView, zoomView } from './waveView';

describe('clampView', () => {
  it('keeps the view inside the track', () => {
    expect(clampView({ start: -5, span: 20 }, 100)).toEqual({ start: 0, span: 20 });
    expect(clampView({ start: 95, span: 20 }, 100)).toEqual({ start: 80, span: 20 });
  });

  it('limits zoom to between two seconds and the whole track', () => {
    expect(clampView({ start: 10, span: 0.1 }, 100)).toEqual({ start: 10, span: 2 });
    expect(clampView({ start: 10, span: 500 }, 100)).toEqual({ start: 0, span: 100 });
  });

  it('shows all of a track shorter than the closest zoom', () => {
    expect(clampView({ start: 0, span: 0.2 }, 1)).toEqual({ start: 0, span: 1 });
  });
});

describe('zoomView', () => {
  it('keeps the anchor at the same place on screen', () => {
    const zoomed = zoomView({ start: 20, span: 40 }, 0.5, 30, 100);
    expect(zoomed).toEqual({ start: 25, span: 20 });
    expect((30 - zoomed.start) / zoomed.span).toBeCloseTo((30 - 20) / 40);
  });

  it('stops at the edges of the track when zooming out', () => {
    expect(zoomView({ start: 0, span: 40 }, 4, 10, 100)).toEqual({ start: 0, span: 100 });
  });
});
