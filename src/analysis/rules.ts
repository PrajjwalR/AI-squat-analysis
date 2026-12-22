// Rule engine: judges one measurement against one criterion's rule.
// Every number used here comes from the skill YAML. Nothing is hard-coded, so
// changing a value in the skill changes the verdict.
import type { Rule } from '../skill/schema';
import type { Status } from './types';

export interface Verdict {
  status: Status;
  /** For target/range rules: which side of the acceptable zone the value fell on. */
  direction?: 'too_high' | 'too_low';
  /** Borderline values are reported as cannot_assess with this flag set. */
  borderline?: boolean;
  /** Plain-language statement of the rule that was applied. */
  ruleText: string;
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);

export function evaluateRule(rule: Rule, value: number): Verdict {
  const doc = rule.document;
  const app = rule.app_assumption ?? { description: '' };

  switch (rule.type) {
    case 'min': {
      // Used for depth: value (relative to the knee centre) plus an offset that
      // moves the reference up to the estimated top of the kneecap.
      const threshold = doc.threshold ?? 0;
      const offset = app.patella_offset ?? 0;
      const band = app.uncertainty_band ?? 0;
      const adjusted = value + offset;
      const ruleText =
        `Document: must be below the reference line (> ${fmt(threshold)}).` +
        (offset || band ? ` App assumption: reference raised by ${fmt(offset)}, ±${fmt(band)} treated as too close to call.` : '');
      if (adjusted > threshold + band) return { status: 'meets', ruleText };
      if (adjusted < threshold - band) return { status: 'does_not_meet', ruleText };
      return { status: 'cannot_assess', borderline: true, ruleText };
    }

    case 'max': {
      const tol = requireNumber(app.tolerance, 'tolerance', rule);
      return {
        status: value <= tol ? 'meets' : 'does_not_meet',
        ruleText: `Document: ${doc.description} App assumption: at most ${fmt(tol)}.`,
      };
    }

    case 'max_abs': {
      const tol = requireNumber(app.tolerance, 'tolerance', rule);
      return {
        status: Math.abs(value) <= tol ? 'meets' : 'does_not_meet',
        ruleText: `Document: ${doc.description} App assumption: within ±${fmt(tol)}.`,
      };
    }

    case 'target': {
      const target = requireNumber(doc.target, 'target', rule);
      const tol = requireNumber(app.tolerance, 'tolerance', rule);
      const ruleText = `Document: about ${fmt(target)}. App assumption: ±${fmt(tol)} accepted.`;
      if (Math.abs(value - target) <= tol) return { status: 'meets', ruleText };
      return { status: 'does_not_meet', direction: value > target ? 'too_high' : 'too_low', ruleText };
    }

    case 'range': {
      const min = requireNumber(app.min, 'min', rule);
      const max = requireNumber(app.max, 'max', rule);
      const ruleText = `Document: ${doc.description} App assumption: between ${fmt(min)} and ${fmt(max)}.`;
      if (value < min) return { status: 'does_not_meet', direction: 'too_low', ruleText };
      if (value > max) return { status: 'does_not_meet', direction: 'too_high', ruleText };
      return { status: 'meets', ruleText };
    }
  }
}

function requireNumber(v: number | undefined, name: string, rule: Rule): number {
  if (typeof v !== 'number') throw new Error(`Skill rule of type "${rule.type}" is missing "${name}".`);
  return v;
}
