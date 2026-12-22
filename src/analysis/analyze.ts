// The analysis pipeline: pose + bar tracks + skill → reps and findings.
//
//   1. Check video quality (person detected? side view? whole body visible?)
//   2. Pick the side facing the camera, measure thigh and foot length
//   3. Detect reps from the smoothed hip height
//   4. For each rep × assessable criterion: compute the metric, judge it with the rule
//   5. Anything unmeasurable becomes "cannot assess" with the reason
import { angleAt, backAngle, chooseSide, LM, median, reliableJoint } from './landmarks';
import { METRICS, segmentLength, type MetricContext } from './metrics';
import { detectReps, fillGaps, smooth } from './reps';
import { evaluateRule } from './rules';
import { formatSource, isAssessable, type AssessableCriterion, type Skill } from '../skill/schema';
import type { AnalysisResult, BarFrame, Finding, MetricResult, OverlayFrame, PoseFrame, Rep, Side, VideoQuality } from './types';

export interface AnalyzeInput {
  frames: PoseFrame[];
  bar: (BarFrame | null)[] | null;
  fps: number;
  durationSec: number;
  skill: Skill;
}

/** Hip must drop at least this many thigh-lengths for a rep to count. */
const REP_MIN_TRAVEL = 0.35;

export function analyze(input: AnalyzeInput): AnalysisResult {
  const { frames, fps, durationSec, skill } = input;
  const side0 = chooseSide(frames);
  const thigh0 = side0 ? segmentLength(frames, side0, 'hip', 'knee') : null;
  const check = side0 && thigh0 && input.bar ? crossCheckBar(input.bar, frames, side0, thigh0) : { bar: input.bar, rejected: 0 };
  const bar = check.bar;
  const quality = assessQuality(frames, bar);
  if (check.rejected > 0) {
    quality.issues.push(
      `Discarded ${check.rejected} bar position${check.rejected === 1 ? '' : 's'} that didn't move with the lifter's shoulders (the tracker likely locked onto the background). Bar results only use positions that agree with the body.`,
    );
  }
  const side = quality.side;
  const overlay = buildOverlay(frames, side);

  const thighLen = side ? segmentLength(frames, side, 'hip', 'knee') : null;
  const footLen = side ? segmentLength(frames, side, 'heel', 'toe') : null;

  if (!side || !thighLen || !footLen || !quality.ok) {
    if (side && (!thighLen || !footLen)) quality.issues.push('Legs or feet were not visible enough to measure body proportions.');
    quality.ok = false;
    return { fps, durationSec, quality, reps: [], findings: [], overlay };
  }

  const hipY = smooth(fillGaps(frames.map((f) => reliableJoint(f, side, 'hip')?.y ?? null)), 5);
  const candidates = detectReps(hipY, REP_MIN_TRAVEL * thighLen);
  // A squat keeps the feet planted. Hip dips while walking out of the rack or
  // stepping are not reps, so they are dropped (and reported) instead of judged.
  const reps = candidates.filter((r) => feetPlanted(frames, side, r, footLen)).map((r, k) => ({ ...r, number: k + 1 }));
  const dropped = candidates.length - reps.length;
  if (dropped > 0) {
    quality.issues.push(`Ignored ${dropped} movement${dropped === 1 ? '' : 's'} where the feet moved (e.g. walking out of the rack); only squats with planted feet are assessed.`);
  }
  if (!reps.length) {
    quality.ok = false;
    quality.issues.push('No complete squat repetitions were found (the hip never went down and back up far enough).');
    return { fps, durationSec, quality, reps, findings: [], overlay };
  }

  const facing = facingDirection(frames, side);
  const globalCaveats: string[] = [];
  const findings: Finding[] = [];
  for (const rep of reps) {
    for (const c of skill.criteria.filter(isAssessable)) {
      const ctx: MetricContext = { frames, bar, side, rep, hipY, thighLen, footLen, facing, fps, globalCaveats };
      findings.push(assessCriterion(c, ctx, frames, quality.angled));
    }
  }
  return { fps, durationSec, quality, reps, findings, overlay };
}

function assessCriterion(c: AssessableCriterion, ctx: MetricContext, frames: PoseFrame[], angled: boolean): Finding {
  const metricFn = METRICS[c.metric];
  const base = {
    rep: ctx.rep.number,
    criterionId: c.id,
    criterionName: c.name,
    source: formatSource(c),
  };
  const result: MetricResult = angled && c.needs_true_side_view
    ? { value: null, unit: '', frameIndex: ctx.rep.bottomIndex, reason: 'The camera is angled, not side-on, which distorts this measurement. Film from directly to the side to assess it.', caveats: [] }
    : metricFn
    ? metricFn(ctx)
    : { value: null, unit: '', frameIndex: ctx.rep.bottomIndex, reason: `The app has no measurement called "${c.metric}" yet.`, caveats: [] };
  const time = frames[result.frameIndex]?.t ?? 0;

  if (result.value === null) {
    return {
      ...base,
      status: 'cannot_assess',
      frameIndex: result.frameIndex,
      time,
      measurement: null,
      ruleApplied: c.rule.document.description,
      explanation: result.reason ?? 'Not measurable.',
      feedback: c.feedback.cannot_assess,
      uncertainty: result.caveats,
    };
  }

  const verdict = evaluateRule(c.rule, result.value);
  const measurement = { value: result.value, unit: result.unit, display: display(result.value, result.unit) };
  const uncertainty = [...result.caveats];
  if (c.side_view === 'partial') uncertainty.push('This criterion is only partly visible from the side; treat the result as an estimate.');

  let feedback: string;
  let explanation: string;
  if (verdict.status === 'meets') {
    feedback = c.feedback.meets;
    explanation = `Measured ${measurement.display}, within the accepted zone.`;
  } else if (verdict.status === 'does_not_meet') {
    feedback = (verdict.direction && c.feedback[verdict.direction]) || c.feedback.does_not_meet || c.feedback.cannot_assess;
    explanation = `Measured ${measurement.display}, outside the accepted zone${verdict.direction ? ` (${verdict.direction === 'too_high' ? 'too high' : 'too low'})` : ''}.`;
  } else {
    feedback = c.feedback.cannot_assess;
    explanation = `Measured ${measurement.display}, too close to the line to call reliably with this video.`;
    uncertainty.push('Borderline result: within the measurement uncertainty band.');
  }

  return { ...base, status: verdict.status, frameIndex: result.frameIndex, time, measurement, ruleApplied: verdict.ruleText, explanation, feedback, uncertainty };
}

function display(value: number, unit: string): string {
  if (unit === '°') return `${value.toFixed(0)}°`;
  if (unit === 's') return `${value.toFixed(2)} s`;
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)} ${unit}`;
}

/** A tracked bar position further than this (thigh-lengths) from its usual offset to the shoulder is rejected. */
const BAR_SHOULDER_TOLERANCE = 0.6;

/**
 * Independent sanity check on the bar tracker: the bar rides on the lifter's
 * back, so its offset from the shoulder landmark stays roughly constant. A
 * "tracked" position that breaks that relationship is marked untracked rather
 * than trusted. Needs no extra model: it's just two tracks agreeing.
 */
export function crossCheckBar(bar: (BarFrame | null)[], frames: PoseFrame[], side: Side, thighLen: number): { bar: (BarFrame | null)[]; rejected: number } {
  const offsets: { i: number; dx: number; dy: number }[] = [];
  bar.forEach((b, i) => {
    const sh = frames[i] && reliableJoint(frames[i]!, side, 'shoulder');
    if (b?.tracked && sh) offsets.push({ i, dx: b.x - sh.x, dy: b.y - sh.y });
  });
  if (offsets.length < 5) return { bar, rejected: 0 };
  const mdx = median(offsets.map((o) => o.dx))!;
  const mdy = median(offsets.map((o) => o.dy))!;
  const limit = BAR_SHOULDER_TOLERANCE * thighLen;
  const bad = new Set(offsets.filter((o) => Math.hypot(o.dx - mdx, o.dy - mdy) > limit).map((o) => o.i));
  if (!bad.size) return { bar, rejected: 0 };
  return { bar: bar.map((b, i) => (b && bad.has(i) ? { ...b, tracked: false } : b)), rejected: bad.size };
}

/** Max horizontal travel of the ankle during the rep, in foot-lengths, must stay below this. */
const MAX_FOOT_TRAVEL = 0.5;

function feetPlanted(frames: PoseFrame[], side: Side, rep: Rep, footLen: number): boolean {
  const xs: number[] = [];
  for (let i = rep.startIndex; i <= rep.endIndex; i++) {
    const a = frames[i] && reliableJoint(frames[i]!, side, 'ankle');
    if (a) xs.push(a.x);
  }
  if (xs.length < 3) return true; // can't tell; keep the rep, its metrics will report missing data
  return (Math.max(...xs) - Math.min(...xs)) / footLen <= MAX_FOOT_TRAVEL;
}

function facingDirection(frames: PoseFrame[], side: Side): 1 | -1 {
  const d: number[] = [];
  for (const f of frames) {
    const heel = reliableJoint(f, side, 'heel');
    const toe = reliableJoint(f, side, 'toe');
    if (heel && toe) d.push(toe.x - heel.x);
  }
  return (median(d) ?? 1) >= 0 ? 1 : -1;
}

export function assessQuality(frames: PoseFrame[], bar: (BarFrame | null)[] | null): VideoQuality {
  const issues: string[] = [];
  const detected = frames.filter((f) => f.landmarks);
  const detectionRate = frames.length ? detected.length / frames.length : 0;
  // Frames before the user's mark are null (no bar data by design); rate is over the rest.
  const barFrames = bar?.filter((b): b is BarFrame => b !== null) ?? [];
  const barTrackRate = bar ? barFrames.filter((b) => b.tracked).length / Math.max(1, barFrames.length) : null;

  if (detectionRate < 0.6) issues.push(`A person was detected in only ${(detectionRate * 100).toFixed(0)}% of frames.`);

  const side = chooseSide(frames);

  // Side-view check: in a true side view both shoulders project close together.
  const ratios: number[] = [];
  for (const f of detected) {
    const l = f.landmarks![LM.leftShoulder]!;
    const r = f.landmarks![LM.rightShoulder]!;
    const hip = f.landmarks![LM.leftHip]!;
    const torso = Math.hypot(l.x - hip.x, l.y - hip.y);
    if (torso > 0) ratios.push(Math.abs(l.x - r.x) / torso);
  }
  const shoulderSpread = median(ratios);
  let ok = detectionRate >= 0.6 && side !== null;
  let angled = false;
  if (shoulderSpread !== null && shoulderSpread > 0.6) {
    issues.push('This does not look like a side view (both shoulders are far apart on screen). The document criteria here need a side-on camera.');
    ok = false;
  } else if (shoulderSpread !== null && shoulderSpread > 0.35) {
    angled = true;
    issues.push(
      'The camera is angled rather than side-on. Only measurements that an angle does not distort (depth, pause at the bottom, heels) are assessed; bar position, back angle, knee position and hip drive show "cannot assess".',
    );
  }

  if (side) {
    const feetVisible = detected.filter((f) => reliableJoint(f, side, 'heel') && reliableJoint(f, side, 'toe')).length / Math.max(1, detected.length);
    if (feetVisible < 0.5) issues.push('Feet are hidden or out of frame in most frames, so midfoot and heel checks may be unavailable.');
  }
  if (bar && barTrackRate !== null && barTrackRate < 0.7) issues.push(`The bar was tracked confidently in only ${(barTrackRate * 100).toFixed(0)}% of frames after it was marked, so bar-path results may be missing.`);
  if (!bar) issues.push('The bar was not marked, so bar-path criteria cannot be assessed.');

  return { ok, angled, side, issues, detectionRate, barTrackRate };
}

function buildOverlay(frames: PoseFrame[], side: Side | null): OverlayFrame[] {
  return frames.map((f) => {
    const p = (j: Parameters<typeof reliableJoint>[2]) => (side ? reliableJoint(f, side, j) : null);
    const sh = p('shoulder');
    const hip = p('hip');
    const knee = p('knee');
    const ankle = p('ankle');
    const heel = p('heel');
    const toe = p('toe');
    return {
      index: f.index,
      t: f.t,
      midfootX: heel && toe ? (heel.x + toe.x) / 2 : null,
      backAngle: sh && hip ? backAngle(sh, hip) : null,
      kneeAngle: hip && knee && ankle ? angleAt(hip, knee, ankle) : null,
      hipAngle: sh && hip && knee ? angleAt(sh, hip, knee) : null,
    };
  });
}

