// Synthetic side-view squatter for tests. Geometry is known exactly, so tests
// can check that measurements and verdicts come out right.
// Lifter faces right (+x). Ankle fixed; shin, thigh and torso rotate with the
// squat phase s (0 = standing, 1 = bottom).
import { LM } from './landmarks';
import type { BarFrame, Point, PoseFrame } from './types';

export interface SyntheticOptions {
  reps?: number;
  fps?: number;
  secondsPerRep?: number;
  /** Thigh angle from vertical at the bottom, degrees. >90 = hip below knee. */
  bottomThighDeg?: number;
  /** Torso lean from vertical at the bottom, degrees (back angle = 90 − this). */
  bottomTorsoLeanDeg?: number;
  /** Shin lean from vertical at the bottom, degrees. */
  bottomShinDeg?: number;
  visibility?: number;
  /** Simulate a front view: shoulders spread apart horizontally. */
  frontView?: boolean;
  /** Bar x offset from midfoot at the bottom, in pixels (forward = +). */
  barForwardAtBottom?: number;
  /** Seconds to hold the bottom position. */
  bottomHold?: number;
  /** Simulate walking out of the rack: the feet travel forward during the first "rep". */
  stepDuringFirstRep?: boolean;
}

const ANKLE = { x: 500, y: 900 };
const SHIN = 220;
const THIGH = 230;
const TORSO = 300;
export const FOOT = { heel: { x: 470, y: 912 }, toe: { x: 570, y: 912 } };
export const MIDFOOT_X = (FOOT.heel.x + FOOT.toe.x) / 2;

const rad = (d: number) => (d * Math.PI) / 180;

/** Phase 0→1→0 per rep, with an optional hold at the bottom. */
function phaseAt(t: number, secondsPerRep: number, hold: number, reps: number): number {
  const lead = 0.5; // standing time before the first rep
  if (t < lead) return 0;
  const cycle = secondsPerRep + hold;
  const k = Math.floor((t - lead) / cycle);
  if (k >= reps) return 0;
  const u = t - lead - k * cycle;
  const half = secondsPerRep / 2;
  if (u < half) return Math.sin((u / half) * (Math.PI / 2)) ** 2;
  if (u < half + hold) return 1;
  const w = u - half - hold;
  return Math.cos((w / half) * (Math.PI / 2)) ** 2;
}

export function syntheticSquat(opts: SyntheticOptions = {}) {
  const {
    reps = 3,
    fps = 15,
    secondsPerRep = 2,
    bottomThighDeg = 105,
    bottomTorsoLeanDeg = 45,
    bottomShinDeg = 30,
    visibility = 0.95,
    frontView = false,
    barForwardAtBottom = 0,
    bottomHold = 0,
    stepDuringFirstRep = false,
  } = opts;
  const duration = 0.5 + reps * (secondsPerRep + bottomHold) + 0.7;
  const n = Math.floor(duration * fps);
  const frames: PoseFrame[] = [];
  const bar: BarFrame[] = [];

  for (let i = 0; i < n; i++) {
    const t = i / fps;
    const s = phaseAt(t, secondsPerRep, bottomHold, reps);
    const inFirstRep = t >= 0.5 && t < 0.5 + secondsPerRep + bottomHold;
    const footDx = stepDuringFirstRep && inFirstRep ? 150 * s : 0; // feet move ~1.5 foot-lengths
    const shin = rad(bottomShinDeg * s);
    const thigh = rad(bottomThighDeg * s);
    const lean = rad(bottomTorsoLeanDeg * s);
    const ankle = { x: ANKLE.x + footDx, y: ANKLE.y };
    const heel = { x: FOOT.heel.x + footDx, y: FOOT.heel.y };
    const toe = { x: FOOT.toe.x + footDx, y: FOOT.toe.y };
    const knee = { x: ankle.x + SHIN * Math.sin(shin), y: ANKLE.y - SHIN * Math.cos(shin) };
    const hip = { x: knee.x - THIGH * Math.sin(thigh), y: knee.y - THIGH * Math.cos(thigh) };
    const shoulder = { x: hip.x + TORSO * Math.sin(lean), y: hip.y - TORSO * Math.cos(lean) };

    const lms: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 0.1 }));
    const set = (idx: number, p: { x: number; y: number }, dx = 0) => (lms[idx] = { x: p.x + dx, y: p.y, v: visibility });
    const spread = frontView ? 250 : 4; // real front view: shoulders ≈ 0.8 torso-lengths apart
    set(LM.leftShoulder, shoulder);
    set(LM.rightShoulder, shoulder, spread);
    for (const [l, r, p] of [
      [LM.leftHip, LM.rightHip, hip],
      [LM.leftKnee, LM.rightKnee, knee],
      [LM.leftAnkle, LM.rightAnkle, ankle],
      [LM.leftHeel, LM.rightHeel, heel],
      [LM.leftToe, LM.rightToe, toe],
    ] as const) {
      set(l, p);
      set(r, p, frontView ? spread / 2 : 2);
    }
    frames.push({ index: i, t, landmarks: lms });
    bar.push({ index: i, t, x: MIDFOOT_X + barForwardAtBottom * s, y: shoulder.y, score: 0.9, tracked: true });
  }
  return { frames, bar, fps, durationSec: duration };
}
