// Draws the annotations for the current video time onto a canvas laid over
// the video. Coordinates are video pixels; the canvas has the video's
// intrinsic size and is scaled with CSS, so markings stay on the body.
//
// Visual language (also shown in the legend):
//   solid dot         = landmark observed with high confidence (visibility ≥ 0.75)
//   hollow dot        = low-confidence landmark (0.5–0.75), used with caution
//   (not drawn)       = hidden / unreliable (< 0.5), never used
//   dashed line       = ESTIMATED reference (midfoot line, top-of-kneecap line)
//   bar path          = tracked plate centre; gaps where tracking was lost
import { jointIndex, MIN_VISIBILITY, OBSERVED_VISIBILITY, type Joint } from './analysis/landmarks';
import type { AnalysisResult, BarFrame, Finding, PoseFrame, Side } from './analysis/types';

export interface OverlayData {
  frames: PoseFrame[];
  bar: (BarFrame | null)[] | null;
  result: AnalysisResult;
  /** Depth findings by rep, to colour the depth line at the bottom. */
  depthByRep: Map<number, Finding>;
  patellaOffset: number;
}

const COLORS = {
  body: '#38bdf8',
  low: '#facc15',
  bar: '#f472b6',
  barLost: '#ef4444',
  ref: '#e5e7eb',
  good: '#22c55e',
  bad: '#ef4444',
  unsure: '#f59e0b',
};

const CHAIN: Joint[] = ['ear', 'shoulder', 'hip', 'knee', 'ankle', 'heel', 'toe'];

export function frameIndexAt(t: number, fps: number, n: number): number {
  return Math.max(0, Math.min(n - 1, Math.round(t * fps)));
}

export function drawOverlay(ctx: CanvasRenderingContext2D, data: OverlayData, t: number) {
  const { frames, bar, result } = data;
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  const side = result.quality.side;
  if (!frames.length || !side) return;
  const u = height / 720; // line-width unit
  const i = frameIndexAt(t, result.fps, frames.length);
  const frame = frames[i]!;

  drawBarPath(ctx, bar, result, i, u);
  drawMidfoot(ctx, result, i, height, u);
  drawSkeleton(ctx, frame, side, u);
  drawDepthAtBottom(ctx, data, frame, side, i, u);
  drawHud(ctx, result, i, u);
}

function pt(frame: PoseFrame, side: Side, j: Joint) {
  const p = frame.landmarks?.[jointIndex(side, j)];
  return p && p.v >= MIN_VISIBILITY ? p : null;
}

function drawSkeleton(ctx: CanvasRenderingContext2D, frame: PoseFrame, side: Side, u: number) {
  ctx.lineWidth = 4 * u;
  ctx.strokeStyle = COLORS.body;
  ctx.lineCap = 'round';
  for (let k = 0; k < CHAIN.length - 1; k++) {
    const a = pt(frame, side, CHAIN[k]!);
    const b = pt(frame, side, CHAIN[k + 1]!);
    if (!a || !b) continue;
    ctx.globalAlpha = Math.min(a.v, b.v) >= OBSERVED_VISIBILITY ? 0.95 : 0.5;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  for (const j of CHAIN) {
    const p = pt(frame, side, j);
    if (!p) continue;
    const observed = p.v >= OBSERVED_VISIBILITY;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 7 * u, 0, Math.PI * 2);
    if (observed) {
      ctx.fillStyle = COLORS.body;
      ctx.fill();
      ctx.lineWidth = 2 * u;
      ctx.strokeStyle = '#0b1220';
      ctx.stroke();
    } else {
      ctx.lineWidth = 3 * u;
      ctx.strokeStyle = COLORS.low;
      ctx.stroke();
    }
  }
}

function drawBarPath(ctx: CanvasRenderingContext2D, bar: (BarFrame | null)[] | null, result: AnalysisResult, i: number, u: number) {
  if (!bar) return;
  // Show the path of the current rep (or everything so far, outside reps).
  const rep = result.reps.find((r) => i >= r.startIndex && i <= r.endIndex);
  const from = rep ? rep.startIndex : 0;
  ctx.lineWidth = 3 * u;
  ctx.strokeStyle = COLORS.bar;
  ctx.beginPath();
  let drawing = false;
  for (let k = from; k <= i; k++) {
    const b = bar[k];
    if (!b || !b.tracked) {
      drawing = false; // leave a visible gap where tracking was lost
      continue;
    }
    if (drawing) ctx.lineTo(b.x, b.y);
    else ctx.moveTo(b.x, b.y);
    drawing = true;
  }
  ctx.stroke();

  const cur = bar[i];
  if (!cur) return;
  if (cur.tracked) {
    ctx.beginPath();
    ctx.arc(cur.x, cur.y, 10 * u, 0, Math.PI * 2);
    ctx.lineWidth = 4 * u;
    ctx.strokeStyle = COLORS.bar;
    ctx.stroke();
  } else {
    const s = 10 * u;
    ctx.strokeStyle = COLORS.barLost;
    ctx.lineWidth = 3 * u;
    ctx.beginPath();
    ctx.moveTo(cur.x - s, cur.y - s);
    ctx.lineTo(cur.x + s, cur.y + s);
    ctx.moveTo(cur.x + s, cur.y - s);
    ctx.lineTo(cur.x - s, cur.y + s);
    ctx.stroke();
    label(ctx, 'bar lost', cur.x + 14 * u, cur.y, COLORS.barLost, u);
  }
}

function drawMidfoot(ctx: CanvasRenderingContext2D, result: AnalysisResult, i: number, height: number, u: number) {
  const x = result.overlay[i]?.midfootX;
  if (x == null) return;
  ctx.save();
  ctx.setLineDash([10 * u, 8 * u]);
  ctx.lineWidth = 2 * u;
  ctx.strokeStyle = COLORS.ref;
  ctx.globalAlpha = 0.8;
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, height);
  ctx.stroke();
  ctx.restore();
  label(ctx, 'midfoot (est.)', x + 6 * u, height - 16 * u, COLORS.ref, u);
}

function drawDepthAtBottom(ctx: CanvasRenderingContext2D, data: OverlayData, frame: PoseFrame, side: Side, i: number, u: number) {
  const rep = data.result.reps.find((r) => Math.abs(i - r.bottomIndex) <= 3);
  if (!rep) return;
  const hip = pt(frame, side, 'hip');
  const knee = pt(frame, side, 'knee');
  const thigh = hip && knee ? Math.hypot(hip.x - knee.x, hip.y - knee.y) : null;
  if (!hip || !knee || !thigh) return;
  const finding = data.depthByRep.get(rep.number);
  const color = finding?.status === 'meets' ? COLORS.good : finding?.status === 'does_not_meet' ? COLORS.bad : COLORS.unsure;
  const kneeTopY = knee.y - data.patellaOffset * thigh;

  ctx.save();
  ctx.setLineDash([8 * u, 6 * u]);
  ctx.lineWidth = 3 * u;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(Math.min(hip.x, knee.x) - 60 * u, kneeTopY);
  ctx.lineTo(Math.max(hip.x, knee.x) + 60 * u, kneeTopY);
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(hip.x, hip.y, 11 * u, 0, Math.PI * 2);
  ctx.lineWidth = 4 * u;
  ctx.strokeStyle = color;
  ctx.stroke();
  const text = finding?.status === 'meets' ? 'hip below knee-top ✓' : finding?.status === 'does_not_meet' ? 'hip above knee-top ✗' : 'depth: too close to call';
  label(ctx, `Rep ${rep.number} bottom · ${text}`, Math.max(hip.x, knee.x) + 66 * u, kneeTopY, color, u);
}

function drawHud(ctx: CanvasRenderingContext2D, result: AnalysisResult, i: number, u: number) {
  const done = result.reps.filter((r) => r.endIndex < i).length;
  const inRep = result.reps.find((r) => i >= r.startIndex && i <= r.endIndex);
  const o = result.overlay[i];
  const lines = [
    inRep ? `Rep ${inRep.number} of ${result.reps.length}` : `Reps completed: ${done}/${result.reps.length}`,
    o?.backAngle != null ? `Back angle ${o.backAngle.toFixed(0)}°` : 'Back angle: not visible',
  ];
  ctx.font = `600 ${18 * u}px Inter, system-ui, sans-serif`;
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 24 * u;
  ctx.fillStyle = 'rgba(11,18,32,0.72)';
  roundRect(ctx, 12 * u, 12 * u, w, lines.length * 26 * u + 12 * u, 10 * u);
  ctx.fill();
  ctx.fillStyle = '#fff';
  lines.forEach((l, k) => ctx.fillText(l, 24 * u, (12 + 26 + k * 26) * u));
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, u: number) {
  ctx.font = `600 ${15 * u}px Inter, system-ui, sans-serif`;
  const w = ctx.measureText(text).width + 12 * u;
  const cx = Math.min(x, ctx.canvas.width - w - 4);
  ctx.fillStyle = 'rgba(11,18,32,0.72)';
  roundRect(ctx, cx, y - 13 * u, w, 22 * u, 6 * u);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(text, cx + 6 * u, y + 3 * u);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
