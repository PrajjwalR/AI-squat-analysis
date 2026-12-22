// One-time setup: downloads the MediaPipe pose model and copies MediaPipe's
// WebAssembly runtime into public/, so the app serves both itself (no CDN at runtime).
import { cp, mkdir, writeFile, access } from 'node:fs/promises';

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';
const MODEL_PATH = 'public/models/pose_landmarker_full.task';

await mkdir('public/models', { recursive: true });
try {
  await access(MODEL_PATH);
  console.log(`${MODEL_PATH} already present`);
} catch {
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`Model download failed: ${res.status}`);
  await writeFile(MODEL_PATH, Buffer.from(await res.arrayBuffer()));
  console.log(`Saved ${MODEL_PATH}`);
}
await cp('node_modules/@mediapipe/tasks-vision/wasm', 'public/wasm', { recursive: true });
console.log('Copied MediaPipe wasm runtime to public/wasm');
