// Barbell tracker: follows the weight plate the user tapped on the first frame.
//
// Method: normalised cross-correlation (NCC) template matching.
//   - On the first frame we copy a square patch of pixels around the tap point.
//   - In each next frame we search a window around the last position for the
//     patch location that looks most similar (NCC score: 1 = identical, 0 = unrelated).
//   - Score below MIN_SCORE → "lost": we keep the last position, mark the frame as
//     untracked (never invent a position), and widen the search next frame.
// NCC ignores overall brightness and contrast changes, which helps with gym lighting.
// The plate's look still drifts during a rep (reflections, motion blur), so while
// the match is confident the template is slowly blended towards the current view
// (adaptive template). Matching also tries the original template, which limits drift.
// From a side view the plate is the largest, most distinctive object attached to
// the bar, so its centre is used as the bar position.

export interface GrayImage {
  width: number;
  height: number;
  data: Float32Array; // luminance 0..255, row-major
}

export interface TrackResult {
  x: number;
  y: number;
  score: number;
  tracked: boolean;
}

export const MIN_SCORE = 0.5;
/** Only learn from confident matches. */
const UPDATE_SCORE = 0.8; // lower values let background leak into the template (seen on the common sample)
/** How much of the current view is blended into the template per confident frame. */
const UPDATE_RATE = 0.15;

export function toGray(rgba: Uint8ClampedArray, width: number, height: number): GrayImage {
  const data = new Float32Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    data[i] = 0.299 * rgba[j]! + 0.587 * rgba[j + 1]! + 0.114 * rgba[j + 2]!;
  }
  return { width, height, data };
}

interface Template {
  size: number;
  values: Float32Array; // mean-subtracted
  norm: number; // sqrt(sum of squares)
}

function blendTemplates(a: Template, b: Template, rate: number): Template {
  const values = new Float32Array(a.values.length);
  let mean = 0;
  for (let i = 0; i < values.length; i++) {
    values[i] = (1 - rate) * a.values[i]! + rate * b.values[i]!;
    mean += values[i]!;
  }
  mean /= values.length;
  let sq = 0;
  for (let i = 0; i < values.length; i++) {
    values[i]! -= mean;
    sq += values[i]! * values[i]!;
  }
  return { size: a.size, values, norm: Math.sqrt(sq) };
}

function extractTemplate(img: GrayImage, cx: number, cy: number, size: number): Template | null {
  const half = Math.floor(size / 2);
  const x0 = Math.round(cx) - half;
  const y0 = Math.round(cy) - half;
  if (x0 < 0 || y0 < 0 || x0 + size > img.width || y0 + size > img.height) return null;
  const values = new Float32Array(size * size);
  let sum = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = img.data[(y0 + y) * img.width + x0 + x]!;
      values[y * size + x] = v;
      sum += v;
    }
  }
  const mean = sum / values.length;
  let sq = 0;
  for (let i = 0; i < values.length; i++) {
    values[i]! -= mean;
    sq += values[i]! * values[i]!;
  }
  return { size, values, norm: Math.sqrt(sq) };
}

/** NCC of the template against the image patch whose top-left corner is (x0, y0). */
function nccAt(img: GrayImage, t: Template, x0: number, y0: number): number {
  const n = t.size;
  let sum = 0;
  for (let y = 0; y < n; y++) {
    const row = (y0 + y) * img.width + x0;
    for (let x = 0; x < n; x++) sum += img.data[row + x]!;
  }
  const mean = sum / (n * n);
  let dot = 0;
  let sq = 0;
  for (let y = 0; y < n; y++) {
    const row = (y0 + y) * img.width + x0;
    for (let x = 0; x < n; x++) {
      const v = img.data[row + x]! - mean;
      dot += v * t.values[y * n + x]!;
      sq += v * v;
    }
  }
  const denom = Math.sqrt(sq) * t.norm;
  return denom > 1e-6 ? dot / denom : 0;
}

/** Best NCC match for the template centre within ±radius of (cx, cy). Coarse grid, then refine. */
export function searchTemplate(img: GrayImage, t: Template, cx: number, cy: number, radius: number) {
  const half = Math.floor(t.size / 2);
  const clampX = (x: number) => Math.min(img.width - t.size, Math.max(0, x));
  const clampY = (y: number) => Math.min(img.height - t.size, Math.max(0, y));
  let best = { x: cx, y: cy, score: -1 };
  const scan = (xc: number, yc: number, r: number, step: number) => {
    for (let dy = -r; dy <= r; dy += step) {
      for (let dx = -r; dx <= r; dx += step) {
        const x0 = clampX(Math.round(xc + dx) - half);
        const y0 = clampY(Math.round(yc + dy) - half);
        const s = nccAt(img, t, x0, y0);
        if (s > best.score) best = { x: x0 + half, y: y0 + half, score: s };
      }
    }
  };
  scan(cx, cy, radius, 2);
  scan(best.x, best.y, 2, 1);
  return best;
}

export class BarTracker {
  private readonly original: Template;
  private template: Template;
  private last: { x: number; y: number };
  private radius: number;
  private readonly baseRadius: number;

  /**
   * @param size template side length in pixels of `img` (should cover the plate hub).
   */
  constructor(img: GrayImage, x: number, y: number, size: number) {
    const s = Math.max(9, Math.round(size) | 1);
    const t = extractTemplate(img, x, y, s);
    if (!t) throw new Error('The selected point is too close to the edge of the video.');
    if (t.norm < 1e-3) throw new Error('The selected area has no visible detail to track. Tap the centre of the weight plate.');
    this.original = t;
    this.template = t;
    this.last = { x, y };
    this.baseRadius = Math.round(s * 0.6);
    this.radius = this.baseRadius;
  }

  /**
   * @param predicted where the plate is expected this frame (e.g. last position
   *   moved by the shoulder's motion). Searching there keeps fast reps tracked
   *   and stops a lost tracker from wandering onto background objects.
   */
  update(img: GrayImage, predicted?: { x: number; y: number }): TrackResult {
    const c = predicted ?? this.last;
    const adaptive = searchTemplate(img, this.template, c.x, c.y, this.radius);
    const fixed = searchTemplate(img, this.original, c.x, c.y, this.radius);
    const m = adaptive.score >= fixed.score ? adaptive : fixed;
    if (m.score >= MIN_SCORE) {
      this.last = { x: m.x, y: m.y };
      this.radius = this.baseRadius;
      if (m.score >= UPDATE_SCORE) {
        const current = extractTemplate(img, m.x, m.y, this.template.size);
        if (current && current.norm > 1e-3) this.template = blendTemplates(this.template, current, UPDATE_RATE);
      }
      return { x: m.x, y: m.y, score: m.score, tracked: true };
    }
    // Lost: report the prediction (or last position) as untracked, search wider next time.
    if (predicted) this.last = { x: predicted.x, y: predicted.y };
    this.radius = Math.min(this.baseRadius * 2, Math.round(this.radius * 1.5));
    return { x: this.last.x, y: this.last.y, score: Math.max(0, m.score), tracked: false };
  }
}
