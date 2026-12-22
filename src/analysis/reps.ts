// Repetition detection from the vertical hip position.
//
// Idea: the hip goes down and comes back up once per rep. We smooth the hip's
// y-coordinate and run a small state machine with hysteresis so jitter can't
// create fake reps:
//   standing --(hip drops > threshold)--> descending
//   descending: remember the lowest hip point (largest y) = bottom
//   descending --(hip rises > threshold above bottom)--> ascending
//   ascending --(hip back near standing height)--> rep complete
import type { Rep } from './types';

/** Centered moving average that ignores gaps (null values). */
export function smooth(values: (number | null)[], window = 5): (number | null)[] {
  const half = Math.floor(window / 2);
  return values.map((v, i) => {
    if (v === null) return null;
    let sum = 0;
    let n = 0;
    for (let k = i - half; k <= i + half; k++) {
      const x = values[k];
      if (x !== null && x !== undefined) {
        sum += x;
        n++;
      }
    }
    return sum / n;
  });
}

/** Fill short gaps (≤ maxGap samples) by linear interpolation. Longer gaps stay null. */
export function fillGaps(values: (number | null)[], maxGap = 3): (number | null)[] {
  const out = [...values];
  let i = 0;
  while (i < out.length) {
    if (out[i] !== null) {
      i++;
      continue;
    }
    const start = i;
    while (i < out.length && out[i] === null) i++;
    const before = out[start - 1];
    const after = out[i];
    const gap = i - start;
    if (gap <= maxGap && before != null && after != null) {
      for (let k = 0; k < gap; k++) out[start + k] = before + ((after - before) * (k + 1)) / (gap + 1);
    }
  }
  return out;
}

/**
 * @param hipY smoothed hip y per frame (pixels, y down). null = not tracked.
 * @param minDepthPx how far the hip must travel to count as a rep (hysteresis).
 */
export function detectReps(hipY: (number | null)[], minDepthPx: number): Rep[] {
  const reps: Rep[] = [];
  type State = 'standing' | 'descending' | 'ascending';
  let state: State = 'standing';
  let topY = Infinity; // smallest y seen while standing (highest hip)
  let topIndex = -1;
  let bottomY = -Infinity;
  let bottomIndex = -1;

  // A finished rep's true end is the highest hip point before the next descent
  // starts, so we finalise endIndex lazily.
  let pending: Rep | null = null;
  const finalise = () => {
    if (pending) {
      reps.push({ ...pending, endIndex: Math.max(pending.endIndex, topIndex) });
      pending = null;
    }
  };

  for (let i = 0; i < hipY.length; i++) {
    const y = hipY[i];
    if (y === null || y === undefined) continue;

    if (state === 'standing') {
      if (y < topY) {
        topY = y;
        topIndex = i;
      }
      if (y - topY > minDepthPx) {
        finalise();
        state = 'descending';
        bottomY = y;
        bottomIndex = i;
      }
    } else if (state === 'descending') {
      if (y > bottomY) {
        bottomY = y;
        bottomIndex = i;
      }
      if (bottomY - y > minDepthPx) state = 'ascending';
    } else {
      // Rep ends once the hip is back within 25% of the travel from the top.
      const backNearTop = y <= topY + (bottomY - topY) * 0.25;
      if (backNearTop) {
        pending = { number: reps.length + 1, startIndex: topIndex, bottomIndex, endIndex: i };
        state = 'standing';
        topY = y;
        topIndex = i;
      }
    }
  }
  finalise();
  return reps.map((r) => tightenRep(r, hipY));
}

/**
 * Trim a rep to the movement itself: start at the last frame near standing
 * height before the descent, end at the first frame back near standing height.
 * Without this, time spent standing or walking (e.g. stepping back after the
 * walk-out) would be counted as part of the rep.
 */
export function tightenRep(rep: Rep, hipY: (number | null)[], nearTop = 0.1): Rep {
  const bottom = hipY[rep.bottomIndex];
  const startTop = hipY[rep.startIndex];
  const endTop = hipY[rep.endIndex];
  if (bottom == null || startTop == null || endTop == null) return rep;
  let start = rep.startIndex;
  for (let i = rep.startIndex; i < rep.bottomIndex; i++) {
    const y = hipY[i];
    if (y != null && y <= startTop + (bottom - startTop) * nearTop) start = i;
  }
  let end = rep.endIndex;
  for (let i = rep.endIndex; i > rep.bottomIndex; i--) {
    const y = hipY[i];
    if (y != null && y <= endTop + (bottom - endTop) * nearTop) end = i;
  }
  return { ...rep, startIndex: start, endIndex: end };
}
