import { describe, expect, it } from 'vitest';
import { BarTracker, type GrayImage } from './barTracker';

/** Noise background with a "plate" (ring + hub) at (cx, cy). */
function frame(cx: number, cy: number, opts: { hide?: boolean; seed?: number } = {}): GrayImage {
  const width = 320;
  const height = 240;
  const data = new Float32Array(width * height);
  let s = opts.seed ?? 7;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < data.length; i++) data[i] = 100 + rand() * 40;
  if (!opts.hide) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < 4) data[y * width + x] = 250;
        else if (d < 14) data[y * width + x] = 30;
        else if (d < 18) data[y * width + x] = 200;
      }
    }
  }
  return { width, height, data };
}

describe('BarTracker', () => {
  it('follows a moving plate', () => {
    const tracker = new BarTracker(frame(160, 60), 160, 60, 31);
    for (let k = 1; k <= 20; k++) {
      const y = 60 + k * 5;
      const r = tracker.update(frame(160 + (k % 3), y, { seed: k + 11 }));
      expect(r.tracked).toBe(true);
      expect(Math.abs(r.y - y)).toBeLessThanOrEqual(1);
    }
  });

  it('reports lost instead of inventing a position when the plate disappears', () => {
    const tracker = new BarTracker(frame(160, 60), 160, 60, 31);
    const r = tracker.update(frame(160, 60, { hide: true, seed: 99 }));
    expect(r.tracked).toBe(false);
  });

  it('refuses a featureless starting point', () => {
    const flat: GrayImage = { width: 100, height: 100, data: new Float32Array(10000).fill(80) };
    expect(() => new BarTracker(flat, 50, 50, 21)).toThrow(/no visible detail/);
  });
});
