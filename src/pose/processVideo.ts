// Runs pose detection and bar tracking over a video, entirely in the browser.
// The video file never leaves the user's device.
//
// We step through the video at a fixed sample rate by seeking (deterministic:
// every sampled frame is processed, unlike playing the video in real time and
// hoping the model keeps up).
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { BarTracker, toGray } from './barTracker';
import type { BarFrame, PoseFrame } from '../analysis/types';

export const SAMPLE_FPS = 15;
/** Bar tracking runs on a downscaled copy of the frame for speed. */
const TRACK_HEIGHT = 360;

export interface ProcessOptions {
  video: HTMLVideoElement;
  /** Plate centre tapped by the user (video pixels) and the time of that frame. null = skip bar tracking. */
  barPoint: { x: number; y: number; t: number } | null;
  /** Template size as a fraction of video height. */
  barTemplateFrac?: number;
  onProgress?: (done: number, total: number) => void;
  /** Called with true while processing waits for the tab to become visible again. */
  onPausedChange?: (paused: boolean) => void;
  signal?: AbortSignal;
}

export interface ProcessOutput {
  frames: PoseFrame[];
  bar: (BarFrame | null)[] | null;
  fps: number;
  durationSec: number;
  width: number;
  height: number;
}

let landmarkerPromise: Promise<PoseLandmarker> | null = null;

/** Rejects if `p` does not settle within `ms`. Nothing in processing may wait forever. */
export function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error(message)), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

export function loadPoseModel(): Promise<PoseLandmarker> {
  landmarkerPromise ??= (async () => {
    const vision = await withTimeout(
      FilesetResolver.forVisionTasks('/wasm'),
      30_000,
      'The analysis engine could not be loaded. Check your connection and reload the page.',
    );
    const make = (delegate: 'GPU' | 'CPU') =>
      PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: '/models/pose_landmarker_full.task', delegate },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    // GPU is much faster, but on some machines creating it fails or never
    // finishes; fall back to CPU in both cases.
    try {
      return await withTimeout(make('GPU'), 20_000, 'GPU start timed out');
    } catch {
      return await withTimeout(make('CPU'), 45_000, 'The pose model could not be started on this device. Try Chrome or Edge on a computer.');
    }
  })();
  landmarkerPromise.catch(() => (landmarkerPromise = null));
  return landmarkerPromise;
}

const SEEK_TIMEOUT_MS = 8_000;

/** Resolves once the tab is visible. Browsers throttle video decoding in background tabs. */
function whenVisible(signal?: AbortSignal): Promise<void> {
  if (!document.hidden) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onChange = () => {
      if (!document.hidden) {
        document.removeEventListener('visibilitychange', onChange);
        resolve();
      }
    };
    document.addEventListener('visibilitychange', onChange);
    signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
  });
}

/** Seek with a timeout and one retry (some decoders drop a seek request silently). */
async function seekReliably(video: HTMLVideoElement, t: number): Promise<void> {
  try {
    await withTimeout(seek(video, t), SEEK_TIMEOUT_MS, 'seek timeout');
  } catch (e) {
    if ((e as Error).message !== 'seek timeout') throw e;
    await withTimeout(
      seek(video, t + 0.001),
      SEEK_TIMEOUT_MS,
      `The browser stopped decoding the video at ${t.toFixed(1)} s. Try converting the video to MP4 (H.264), or use Chrome.`,
    );
  }
}

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('The browser could not decode this part of the video.'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.currentTime = t;
  });
}

export async function processVideo(opts: ProcessOptions): Promise<ProcessOutput> {
  const { video, barPoint, onProgress, onPausedChange, signal } = opts;
  const landmarker = await loadPoseModel();
  const width = video.videoWidth;
  const height = video.videoHeight;
  const durationSec = video.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0 || !width || !height) {
    throw new Error('This video does not report its length, so it cannot be analysed frame by frame. Convert it to MP4 and try again.');
  }
  const total = Math.max(1, Math.floor(durationSec * SAMPLE_FPS));

  const scale = TRACK_HEIGHT / height;
  const tw = Math.round(width * scale);
  const th = TRACK_HEIGHT;
  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  const frames: PoseFrame[] = [];
  const bar: (BarFrame | null)[] | null = barPoint ? [] : null;
  let tracker: BarTracker | null = null;
  // Shoulder position (video px) at the previous frame, to predict the bar's motion.
  let prevShoulder: { x: number; y: number } | null = null;
  /** The better-visible shoulder; in a side view both project almost on top of each other. */
  const shoulderOf = (f: PoseFrame) => {
    const l = f.landmarks?.[11];
    const r = f.landmarks?.[12];
    const best = l && r ? (l.v >= r.v ? l : r) : (l ?? r);
    return best && best.v >= 0.5 ? { x: best.x, y: best.y } : null;
  };

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const t = i / SAMPLE_FPS;
    if (document.hidden) {
      onPausedChange?.(true);
      await whenVisible(signal);
      onPausedChange?.(false);
    }
    await seekReliably(video, t);

    const res = landmarker.detectForVideo(video, Math.round(t * 1000) + 1);
    const lms = res.landmarks[0];
    frames.push({
      index: i,
      t,
      landmarks: lms ? lms.map((p) => ({ x: p.x * width, y: p.y * height, v: p.visibility ?? 0 })) : null,
    });

    if (bar && barPoint && t + 0.5 / SAMPLE_FPS < barPoint.t) {
      bar.push(null); // before the marked frame: no bar data, never guessed
    } else if (bar && barPoint) {
      ctx.drawImage(video, 0, 0, tw, th);
      const gray = toGray(ctx.getImageData(0, 0, tw, th).data, tw, th);
      if (!tracker) {
        tracker = new BarTracker(gray, barPoint.x * scale, barPoint.y * scale, (opts.barTemplateFrac ?? 0.09) * th);
        bar.push({ index: i, t, x: barPoint.x, y: barPoint.y, score: 1, tracked: true });
      } else {
        // Predict: the bar rides on the back, so it moves like the shoulder did since last frame.
        const sh = shoulderOf(frames[frames.length - 1]!);
        const prevBar = bar[bar.length - 1];
        const predicted =
          sh && prevShoulder && prevBar ? { x: (prevBar.x + sh.x - prevShoulder.x) * scale, y: (prevBar.y + sh.y - prevShoulder.y) * scale } : undefined;
        const r = tracker.update(gray, predicted);
        bar.push({ index: i, t, x: r.x / scale, y: r.y / scale, score: r.score, tracked: r.tracked });
      }
      prevShoulder = shoulderOf(frames[frames.length - 1]!);
    }
    onProgress?.(i + 1, total);
  }
  return { frames, bar, fps: SAMPLE_FPS, durationSec, width, height };
}
