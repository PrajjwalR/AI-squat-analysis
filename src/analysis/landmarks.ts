// MediaPipe Pose landmark indices and geometry helpers.
// https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker
import type { Point, PoseFrame, Side } from './types';

export const LM = {
  nose: 0,
  leftEar: 7,
  rightEar: 8,
  leftShoulder: 11,
  rightShoulder: 12,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftToe: 31, // MediaPipe calls this "foot index"
  rightToe: 32,
} as const;

export type Joint = 'shoulder' | 'hip' | 'knee' | 'ankle' | 'heel' | 'toe' | 'ear' | 'wrist';

const SIDE_INDEX: Record<Side, Record<Joint, number>> = {
  left: {
    shoulder: LM.leftShoulder,
    hip: LM.leftHip,
    knee: LM.leftKnee,
    ankle: LM.leftAnkle,
    heel: LM.leftHeel,
    toe: LM.leftToe,
    ear: LM.leftEar,
    wrist: LM.leftWrist,
  },
  right: {
    shoulder: LM.rightShoulder,
    hip: LM.rightHip,
    knee: LM.rightKnee,
    ankle: LM.rightAnkle,
    heel: LM.rightHeel,
    toe: LM.rightToe,
    ear: LM.rightEar,
    wrist: LM.rightWrist,
  },
};

export function jointIndex(side: Side, joint: Joint): number {
  return SIDE_INDEX[side][joint];
}

/** Points at or above this visibility are drawn as "observed". */
export const OBSERVED_VISIBILITY = 0.75;
/** Below this the point is not used for any measurement. */
export const MIN_VISIBILITY = 0.5;

export function joint(frame: PoseFrame, side: Side, j: Joint): Point | null {
  const p = frame.landmarks?.[jointIndex(side, j)];
  return p ?? null;
}

/** Joint only if visible enough to measure with. */
export function reliableJoint(frame: PoseFrame, side: Side, j: Joint): Point | null {
  const p = joint(frame, side, j);
  return p && p.v >= MIN_VISIBILITY ? p : null;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Angle at vertex b formed by a-b-c, in degrees (0..180). */
export function angleAt(a: Point, b: Point, c: Point): number {
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const cos = (v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y));
  return (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
}

/**
 * Back angle: the hip→shoulder line against the horizontal, in degrees.
 * 90 = torso vertical, 0 = torso horizontal. Assumes a level camera
 * (the document assumes a horizontal floor).
 */
export function backAngle(shoulder: Point, hip: Point): number {
  const rise = hip.y - shoulder.y; // y grows downward
  const run = Math.abs(shoulder.x - hip.x);
  return (Math.atan2(rise, run) * 180) / Math.PI;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Pick the body side facing the camera: the side whose leg and torso points
 * have the higher average visibility.
 */
export function chooseSide(frames: PoseFrame[]): Side | null {
  const joints: Joint[] = ['shoulder', 'hip', 'knee', 'ankle', 'heel', 'toe'];
  let left = 0;
  let right = 0;
  let n = 0;
  for (const f of frames) {
    if (!f.landmarks) continue;
    n++;
    for (const j of joints) {
      left += f.landmarks[jointIndex('left', j)]?.v ?? 0;
      right += f.landmarks[jointIndex('right', j)]?.v ?? 0;
    }
  }
  if (!n) return null;
  return left >= right ? 'left' : 'right';
}
