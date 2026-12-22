// Shared data shapes for the analysis pipeline.
// All coordinates are in video PIXELS (x right, y DOWN), never MediaPipe's
// normalised 0..1 values, because angles are wrong on non-square frames otherwise.

export interface Point {
  x: number;
  y: number;
  /** MediaPipe visibility 0..1 (how likely the point is visible, not occluded). */
  v: number;
}

/** One sampled video frame. */
export interface PoseFrame {
  index: number;
  /** Seconds from the start of the video. */
  t: number;
  /** 33 MediaPipe pose landmarks in pixels, or null when no person was detected. */
  landmarks: Point[] | null;
}

export interface BarFrame {
  index: number;
  t: number;
  x: number;
  y: number;
  /** Template-match score 0..1. Low score = tracker is unsure. */
  score: number;
  tracked: boolean;
}

export type Side = 'left' | 'right';

export interface Rep {
  number: number;
  startIndex: number;
  bottomIndex: number;
  endIndex: number;
}

export type Status = 'meets' | 'does_not_meet' | 'cannot_assess';

export interface Measurement {
  value: number;
  unit: string;
  /** Human-readable value, e.g. "48°" or "0.12 foot-lengths". */
  display: string;
}

/** Result of computing one metric for one rep. value === null → not measurable. */
export interface MetricResult {
  value: number | null;
  unit: string;
  /** Frame the evidence comes from (usually the bottom frame). */
  frameIndex: number;
  /** Why the metric could not be measured, when value is null. */
  reason?: string;
  /** Things that reduce confidence even when a value exists. */
  caveats: string[];
}

export interface Finding {
  rep: number;
  criterionId: string;
  criterionName: string;
  source: string;
  status: Status;
  frameIndex: number;
  time: number;
  measurement: Measurement | null;
  /** The rule as applied, e.g. "Document: about 45° · App assumption: ±15°". */
  ruleApplied: string;
  explanation: string;
  feedback: string;
  uncertainty: string[];
}

export interface VideoQuality {
  ok: boolean;
  /** Camera is angled rather than side-on: horizontal measurements are unreliable. */
  angled: boolean;
  side: Side | null;
  issues: string[];
  /** Fraction of frames with a detected person. */
  detectionRate: number;
  /** Fraction of frames where the bar was tracked confidently (null if bar not marked). */
  barTrackRate: number | null;
}

export interface AnalysisResult {
  fps: number;
  durationSec: number;
  quality: VideoQuality;
  reps: Rep[];
  findings: Finding[];
  /** Derived per-frame series used by the overlay (pixels). */
  overlay: OverlayFrame[];
}

export interface OverlayFrame {
  index: number;
  t: number;
  midfootX: number | null;
  backAngle: number | null;
  kneeAngle: number | null;
  hipAngle: number | null;
}
