// Deterministic summary of the findings (works without any AI).
import type { AnalysisResult, Finding, Status } from './analysis/types';
import type { Skill } from './skill/schema';

export interface CriterionSummary {
  criterionId: string;
  name: string;
  source: string;
  counts: Record<Status, number>;
  byRep: Finding[];
}

export function summariseByCriterion(result: AnalysisResult): CriterionSummary[] {
  const map = new Map<string, CriterionSummary>();
  for (const f of result.findings) {
    let s = map.get(f.criterionId);
    if (!s) {
      s = { criterionId: f.criterionId, name: f.criterionName, source: f.source, counts: { meets: 0, does_not_meet: 0, cannot_assess: 0 }, byRep: [] };
      map.set(f.criterionId, s);
    }
    s.counts[f.status]++;
    s.byRep.push(f);
  }
  return [...map.values()];
}

/** Priority order follows the skill (depth first, then balance, etc.). */
export function headline(result: AnalysisResult, skill: Skill): { title: string; detail: string; tone: 'good' | 'warn' | 'bad' | 'neutral' } {
  if (!result.quality.ok) {
    return { title: "We couldn't assess this video", detail: result.quality.issues[0] ?? 'The video did not meet the recording requirements.', tone: 'bad' };
  }
  const summary = summariseByCriterion(result);
  const order = skill.criteria.map((c) => c.id);
  const failing = summary.filter((s) => s.counts.does_not_meet > 0).sort((a, b) => order.indexOf(a.criterionId) - order.indexOf(b.criterionId));
  const assessed = summary.reduce((n, s) => n + s.counts.meets + s.counts.does_not_meet, 0);
  const reps = result.reps.length;
  if (assessed === 0) return { title: `${reps} rep${reps === 1 ? '' : 's'} found, but nothing could be measured reliably`, detail: 'See the tracking notes below.', tone: 'warn' };
  const coverage = result.quality.angled
    ? 'The camera was angled, so only depth, pausing and heels could be checked. Film from directly to the side for a full assessment.'
    : 'Some criteria cannot be judged from a side view; see the list at the bottom.';
  if (!failing.length) return { title: `${reps} rep${reps === 1 ? '' : 's'}: everything we could measure met the standard`, detail: coverage, tone: result.quality.angled ? 'warn' : 'good' };
  const top = failing[0]!;
  return {
    title: `${reps} rep${reps === 1 ? '' : 's'}: main thing to work on is ${top.name.toLowerCase()}`,
    detail: `Did not meet the standard in ${top.counts.does_not_meet} of ${reps} reps.${failing.length > 1 ? ` ${failing.length - 1} other standard${failing.length > 2 ? 's' : ''} also need${failing.length > 2 ? '' : 's'} attention.` : ''}`,
    tone: 'bad',
  };
}

export const STATUS_LABEL: Record<Status, string> = {
  meets: 'Meets standard',
  does_not_meet: 'Does not meet',
  cannot_assess: 'Cannot assess',
};

export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = (t % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}
