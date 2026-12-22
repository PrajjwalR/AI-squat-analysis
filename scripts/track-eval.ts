// Offline bar-tracker check on real footage (no browser needed).
// Make frames:  ffmpeg -i video.mp4 -vf "fps=15,scale=W:360" -f rawvideo -pix_fmt gray frames.raw
// Run:          npx tsx scripts/track-eval.ts frames.raw W startFrame x360 y360
import { readFileSync } from 'node:fs';
import { BarTracker, type GrayImage } from '../src/pose/barTracker';

const [file, w, start, x, y] = process.argv.slice(2);
const width = Number(w);
const height = 360;
const raw = readFileSync(file!);
const n = Math.floor(raw.length / (width * height));
const frame = (i: number): GrayImage => ({ width, height, data: Float32Array.from(raw.subarray(i * width * height, (i + 1) * width * height)) });

const s = Number(start);
const tracker = new BarTracker(frame(s), Number(x), Number(y), 0.09 * height);
const out: string[] = [];
let lost = 0;
for (let i = s + 1; i < n; i++) {
  const r = tracker.update(frame(i));
  if (!r.tracked) lost++;
  out.push(`${i}:${r.tracked ? 'T' : 'L'}${r.score.toFixed(2)}@${Math.round(r.y * 3)}`);
}
console.log(`frames ${n}, tracked ${n - s - 1 - lost}/${n - s - 1}`);
console.log(out.join(' '));
