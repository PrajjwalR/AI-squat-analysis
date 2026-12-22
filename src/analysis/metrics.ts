// Per-rep measurements. Each metric returns a number, or null plus a reason.
// Metrics never judge anything; judging is done by rules.ts with values from
// the skill file. The skill refers to these by name (`metric:` field).
import {
  backAngle,
  distance,
  median,
  reliableJoint,
  type Joint,
} from './landmarks';
import type { BarFrame, MetricResult, Point, PoseFrame, Rep, Side } from './types';

export interface MetricContext {
  frames: PoseFrame[];
  bar: (BarFrame | null)[] | null;
  side: Side;
  rep: Rep;
  /** Smoothed hip y per frame (pixels). */
  hipY: (number | null)[];
  /** Median hip–knee distance, pixels. */
  thighLen: number;
  /** Median heel–toe distance, pixels. */
  footLen: number;
  /** +1 if the lifter faces right (toes to the right of heels), -1 if left. */
  facing: 1 | -1;
  fps: number;
  /** Caveats that apply to every measurement in this video (e.g. angled camera). */
  globalCaveats: string[];
}

type MetricFn = (ctx: MetricContext) => MetricResult;

const BOTTOM_WINDOW = 2; // frames either side of the bottom used for a median
const MIN_BAR_COVERAGE = 0.7; // share of rep frames the bar must be tracked in

function fail(ctx: MetricContext, frameIndex: number, unit: string, reason: string): MetricResult {
  return { value: null, unit, frameIndex, reason, caveats: [] };
}

function ok(ctx: MetricContext, frameIndex: number, unit: string, value: number, caveats: string[] = []): MetricResult {
  return { value, unit, frameIndex, caveats: [...ctx.globalCaveats, ...caveats] };
}

/** Median of f(frame) over the bottom window; null if fewer than 2 frames have all joints visible. */
function aroundBottom(ctx: MetricContext, joints: Joint[], f: (pts: Record<string, Point>) => number): number | null {
  const values: number[] = [];
  for (let i = ctx.rep.bottomIndex - BOTTOM_WINDOW; i <= ctx.rep.bottomIndex + BOTTOM_WINDOW; i++) {
    const frame = ctx.frames[i];
    if (!frame) continue;
    const pts: Record<string, Point> = {};
    let all = true;
    for (const j of joints) {
      const p = reliableJoint(frame, ctx.side, j);
      if (!p) {
        all = false;
        break;
      }
      pts[j] = p;
    }
    if (all) values.push(f(pts));
  }
  return values.length >= 2 ? median(values) : null;
}

function repFrames(ctx: MetricContext): PoseFrame[] {
  return ctx.frames.slice(ctx.rep.startIndex, ctx.rep.endIndex + 1);
}

/** Median midfoot x over the rep (the feet don't move, so a median removes jitter). */
function midfootX(ctx: MetricContext): number | null {
  const xs: number[] = [];
  for (const f of repFrames(ctx)) {
    const heel = reliableJoint(f, ctx.side, 'heel');
    const toe = reliableJoint(f, ctx.side, 'toe');
    if (heel && toe) xs.push((heel.x + toe.x) / 2);
  }
  return xs.length >= 3 ? median(xs) : null;
}

function trackedBar(ctx: MetricContext): BarFrame[] | null {
  if (!ctx.bar) return null;
  const inRep = ctx.bar.slice(ctx.rep.startIndex, ctx.rep.endIndex + 1);
  const tracked = inRep.filter((b): b is BarFrame => !!b && b.tracked);
  return tracked.length >= inRep.length * MIN_BAR_COVERAGE ? tracked : null;
}

const HIP_JOINT_CAVEAT = 'Pose model gives the hip joint centre, not the shorts crease the document uses.';

export const METRICS: Record<string, MetricFn> = {
  /** (hip y − knee y) / thigh length at the bottom. Positive = hip below the knee centre. */
  depth_margin(ctx) {
    const v = aroundBottom(ctx, ['hip', 'knee'], (p) => (p.hip!.y - p.knee!.y) / ctx.thighLen);
    if (v === null) return fail(ctx, ctx.rep.bottomIndex, 'thigh-lengths', 'Hip or knee not visible enough at the bottom.');
    return ok(ctx, ctx.rep.bottomIndex, 'thigh-lengths', v, [HIP_JOINT_CAVEAT, 'Top of kneecap is estimated from the knee centre.']);
  },

  /** Torso (hip→shoulder) angle to horizontal at the bottom, degrees. */
  back_angle_bottom(ctx) {
    const v = aroundBottom(ctx, ['shoulder', 'hip'], (p) => backAngle(p.shoulder!, p.hip!));
    if (v === null) return fail(ctx, ctx.rep.bottomIndex, '°', 'Shoulder or hip not visible enough at the bottom.');
    return ok(ctx, ctx.rep.bottomIndex, '°', v, ['Torso line uses shoulder and hip points; assumes a level camera.']);
  },

  /** Knee horizontal position past the toe at the bottom, in foot-lengths (forward = positive). */
  knee_ahead_of_toe(ctx) {
    const v = aroundBottom(ctx, ['knee', 'toe'], (p) => ((p.knee!.x - p.toe!.x) * ctx.facing) / ctx.footLen);
    if (v === null) return fail(ctx, ctx.rep.bottomIndex, 'foot-lengths', 'Knee or toe not visible enough at the bottom.');
    return ok(ctx, ctx.rep.bottomIndex, 'foot-lengths', v);
  },

  /** Largest bar distance from the midfoot during the rep, foot-lengths (forward = positive). */
  bar_midfoot_max_offset(ctx) {
    const bar = trackedBar(ctx);
    if (!bar) return fail(ctx, ctx.rep.bottomIndex, 'foot-lengths', ctx.bar ? 'Bar was not tracked confidently for most of this rep.' : 'Bar was not marked, so it could not be tracked.');
    const mid = midfootX(ctx);
    if (mid === null) return fail(ctx, ctx.rep.bottomIndex, 'foot-lengths', 'Heel or toe not visible enough to locate the midfoot.');
    let worst = bar[0]!;
    let worstOffset = 0;
    for (const b of bar) {
      const off = ((b.x - mid) * ctx.facing) / ctx.footLen;
      if (Math.abs(off) > Math.abs(worstOffset)) {
        worstOffset = off;
        worst = b;
      }
    }
    return ok(ctx, worst.index, 'foot-lengths', worstOffset, [
      'Bar position is the tracked point on the weight plate; an angled camera shifts it.',
      "Foot-length = distance between the pose model's heel and toe points, which is shorter than the shoe (about 0.7× on the common sample), so offsets read larger than in shoe-lengths.",
    ]);
  },

  /** Total sideways bar travel during the rep, foot-lengths. */
  bar_horizontal_range(ctx) {
    const bar = trackedBar(ctx);
    if (!bar) return fail(ctx, ctx.rep.bottomIndex, 'foot-lengths', ctx.bar ? 'Bar was not tracked confidently for most of this rep.' : 'Bar was not marked, so it could not be tracked.');
    const xs = bar.map((b) => b.x);
    const range = (Math.max(...xs) - Math.min(...xs)) / ctx.footLen;
    return ok(ctx, ctx.rep.bottomIndex, 'foot-lengths', range);
  },

  /** Change in back angle from the bottom to one third of the way up. Positive = torso became more vertical. */
  back_angle_change_early_ascent(ctx) {
    const { rep, hipY } = ctx;
    const bottomY = hipY[rep.bottomIndex];
    const endY = hipY[rep.endIndex];
    if (bottomY == null || endY == null) return fail(ctx, rep.bottomIndex, '°', 'Hip not tracked at the bottom or top of the rep.');
    const targetY = bottomY - (bottomY - endY) / 3;
    let k = -1;
    for (let i = rep.bottomIndex; i <= rep.endIndex; i++) {
      const y = hipY[i];
      if (y != null && y <= targetY) {
        k = i;
        break;
      }
    }
    const angleAt = (i: number) => {
      const f = ctx.frames[i];
      const s = f && reliableJoint(f, ctx.side, 'shoulder');
      const h = f && reliableJoint(f, ctx.side, 'hip');
      return s && h ? backAngle(s, h) : null;
    };
    const a0 = angleAt(rep.bottomIndex);
    const a1 = k >= 0 ? angleAt(k) : null;
    if (a0 === null || a1 === null) return fail(ctx, rep.bottomIndex, '°', 'Shoulder or hip not visible enough during the start of the ascent.');
    return ok(ctx, k, '°', a1 - a0, ['Indirect sign of hip drive; the document describes the movement, not an angle.']);
  },

  /** Seconds the hip stays within 3% of body height of its lowest point. */
  bottom_pause_seconds(ctx) {
    const { rep, hipY, frames } = ctx;
    const bottomY = hipY[rep.bottomIndex];
    const start = frames[rep.startIndex];
    const sh = start && reliableJoint(start, ctx.side, 'shoulder');
    const an = start && reliableJoint(start, ctx.side, 'ankle');
    if (bottomY == null || !sh || !an) return fail(ctx, rep.bottomIndex, 's', 'Body height or bottom position could not be measured.');
    const band = 0.03 * Math.abs(an.y - sh.y);
    let a = rep.bottomIndex;
    let b = rep.bottomIndex;
    while (a > rep.startIndex && (hipY[a - 1] ?? -Infinity) >= bottomY - band) a--;
    while (b < rep.endIndex && (hipY[b + 1] ?? -Infinity) >= bottomY - band) b++;
    const seconds = (frames[b]!.t - frames[a]!.t);
    return ok(ctx, rep.bottomIndex, 's', seconds, [`Timing resolution is about ${(1 / ctx.fps).toFixed(2)} s.`]);
  },

  /** Highest rise of the heel above its position at the start of the rep, foot-lengths. */
  heel_lift(ctx) {
    const frames = repFrames(ctx);
    const heelYs = frames.map((f) => reliableJoint(f, ctx.side, 'heel')?.y ?? null);
    const tracked = heelYs.filter((y): y is number => y !== null);
    if (tracked.length < frames.length * 0.7) return fail(ctx, ctx.rep.bottomIndex, 'foot-lengths', 'Heel hidden or out of frame for much of the rep.');
    const baseline = median(tracked.slice(0, 3))!;
    let worst = 0;
    let worstIdx = ctx.rep.bottomIndex;
    heelYs.forEach((y, i) => {
      if (y !== null && baseline - y > worst) {
        worst = baseline - y;
        worstIdx = ctx.rep.startIndex + i;
      }
    });
    return ok(ctx, worstIdx, 'foot-lengths', worst / ctx.footLen);
  },
};

/** Median distance between two joints across all frames where both are reliable. */
export function segmentLength(frames: PoseFrame[], side: Side, a: Joint, b: Joint): number | null {
  const d: number[] = [];
  for (const f of frames) {
    const p = reliableJoint(f, side, a);
    const q = reliableJoint(f, side, b);
    if (p && q) d.push(distance(p, q));
  }
  return median(d);
}
