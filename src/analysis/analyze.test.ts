import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { skillSchema, type Skill } from '../skill/schema';
import { analyze } from './analyze';
import { syntheticSquat } from './synthetic';
import type { Finding } from './types';

const loadSkill = (): Skill => skillSchema.parse(parse(readFileSync('skill/squat-standards.yaml', 'utf8')));

function run(opts: Parameters<typeof syntheticSquat>[0] = {}, skill = loadSkill()) {
  const s = syntheticSquat(opts);
  return analyze({ ...s, skill });
}
const find = (findings: Finding[], id: string, rep = 1) => findings.find((f) => f.criterionId === id && f.rep === rep)!;

describe('skill file', () => {
  it('validates and separates assessable from non-assessable criteria', () => {
    const skill = loadSkill();
    const assessable = skill.criteria.filter((c) => c.side_view !== 'not_assessable').map((c) => c.id);
    expect(assessable).toContain('depth');
    expect(skill.criteria.find((c) => c.id === 'knees_out')?.side_view).toBe('not_assessable');
    for (const c of skill.criteria) expect(c.source.section.length).toBeGreaterThan(0);
  });
});

describe('analyze', () => {
  it('counts every rep and finds the bottom', () => {
    const r = run({ reps: 4 });
    expect(r.quality.ok).toBe(true);
    expect(r.reps).toHaveLength(4);
    for (const rep of r.reps) expect(rep.bottomIndex).toBeGreaterThan(rep.startIndex);
  });

  it('ignores a hip dip where the feet moved (walking out of the rack)', () => {
    const r = run({ reps: 3, stepDuringFirstRep: true });
    expect(r.reps).toHaveLength(2);
    expect(r.reps[0]!.number).toBe(1);
    expect(r.quality.issues.join(' ')).toMatch(/Ignored 1 movement/);
  });

  it('passes depth when the hip drops well below the knee', () => {
    const f = find(run({ bottomThighDeg: 110 }).findings, 'depth');
    expect(f.status).toBe('meets');
    expect(f.measurement!.value).toBeGreaterThan(0);
  });

  it('fails depth on a half squat', () => {
    expect(find(run({ bottomThighDeg: 65 }).findings, 'depth').status).toBe('does_not_meet');
  });

  it('reports borderline depth as cannot assess instead of guessing', () => {
    // hip ~0.1 thigh-lengths above knee centre ≈ at the estimated top of the kneecap
    const f = find(run({ bottomThighDeg: 84 }).findings, 'depth');
    expect(f.status).toBe('cannot_assess');
    expect(f.uncertainty.join(' ')).toMatch(/Borderline/);
  });

  it('measures the back angle at the bottom', () => {
    const f = find(run({ bottomTorsoLeanDeg: 45 }).findings, 'back_angle_bottom');
    // median over the frames around the bottom, so slightly less lean than the exact bottom
    expect(Math.abs(f.measurement!.value - 45)).toBeLessThan(2);
    expect(f.status).toBe('meets');
    const upright = find(run({ bottomTorsoLeanDeg: 15 }).findings, 'back_angle_bottom');
    expect(upright.status).toBe('does_not_meet');
    expect(upright.feedback).toMatch(/too vertical/);
  });

  it('flags the bar drifting forward of the midfoot', () => {
    expect(find(run({ barForwardAtBottom: 0 }).findings, 'bar_over_midfoot').status).toBe('meets');
    const f = find(run({ barForwardAtBottom: 60 }).findings, 'bar_over_midfoot');
    expect(f.status).toBe('does_not_meet');
    expect(f.measurement!.value).toBeCloseTo(0.6, 1); // 60 px / 100 px foot
  });

  it('flags a pause at the bottom', () => {
    expect(find(run({ bottomHold: 0 }).findings, 'no_pause_bottom').status).toBe('meets');
    expect(find(run({ bottomHold: 1.5 }).findings, 'no_pause_bottom').status).toBe('does_not_meet');
  });

  it('returns cannot assess when landmarks are not visible enough', () => {
    const r = run({ visibility: 0.3 });
    expect(r.quality.ok).toBe(false);
    expect(r.findings).toHaveLength(0);
  });

  it('rejects a front-view video instead of producing numbers', () => {
    const r = run({ frontView: true });
    expect(r.quality.ok).toBe(false);
    expect(r.quality.issues.join(' ')).toMatch(/side view/);
  });

  it('marks bar criteria cannot assess when the bar was not marked', () => {
    const s = syntheticSquat();
    const r = analyze({ ...s, bar: null, skill: loadSkill() });
    expect(find(r.findings, 'bar_over_midfoot').status).toBe('cannot_assess');
    expect(find(r.findings, 'depth').status).toBe('meets');
  });

  it('a skill edit changes the verdict without code changes', () => {
    const skill = loadSkill();
    expect(find(run({ bottomTorsoLeanDeg: 30 }, skill).findings, 'back_angle_bottom').status).toBe('does_not_meet');
    const back = skill.criteria.find((c) => c.id === 'back_angle_bottom');
    if (!back || back.side_view === 'not_assessable') throw new Error('missing');
    back.rule.document.target = 60; // "about 60°" instead of "about 45°"
    expect(find(run({ bottomTorsoLeanDeg: 30 }, skill).findings, 'back_angle_bottom').status).toBe('meets');
  });

  it('handles a criterion whose metric the app does not implement', () => {
    const skill = loadSkill();
    const depth = skill.criteria.find((c) => c.id === 'depth');
    if (!depth || depth.side_view === 'not_assessable') throw new Error('missing');
    skill.criteria.push({ ...depth, id: 'new_rule', metric: 'not_a_metric' });
    const f = find(run({}, skill).findings, 'new_rule');
    expect(f.status).toBe('cannot_assess');
    expect(f.explanation).toMatch(/no measurement/);
  });
});

describe('rep boundaries', () => {
  it('starts each rep at the descent, not during earlier standing time', async () => {
    const { detectReps } = await import('./reps');
    // stand (with a slow drift) for 20 frames, then one squat
    const y = [...Array.from({ length: 20 }, (_, i) => 100 + i * 0.2), ...[110, 130, 160, 190, 200, 190, 160, 130, 108, 104, 104]];
    const [rep] = detectReps(y, 30);
    expect(rep!.startIndex).toBeGreaterThanOrEqual(19);
    expect(rep!.endIndex).toBeLessThanOrEqual(y.length - 2);
  });
});

describe('angled camera', () => {
  it('assesses depth but refuses horizontal measurements', () => {
    const s = syntheticSquat();
    // spread the shoulders to ~0.45 torso-lengths: an oblique (not side-on) camera
    for (const f of s.frames) f.landmarks![12] = { ...f.landmarks![12]!, x: f.landmarks![11]!.x + 135 };
    const r = analyze({ ...s, skill: skillSchema.parse(parse(readFileSync('skill/squat-standards.yaml', 'utf8'))) });
    expect(r.quality.ok).toBe(true);
    expect(r.quality.angled).toBe(true);
    const get = (id: string) => r.findings.find((f) => f.criterionId === id && f.rep === 1)!;
    expect(get('depth').status).toBe('meets');
    expect(get('bar_over_midfoot').status).toBe('cannot_assess');
    expect(get('back_angle_bottom').explanation).toMatch(/camera is angled/);
  });
});

describe('bar cross-check', () => {
  it('rejects bar positions that stop moving with the body (tracker stuck on background)', () => {
    const s = syntheticSquat({ reps: 2 });
    // freeze the "tracked" bar in mid-air for the second half of the video
    const half = Math.floor(s.bar.length / 2);
    const frozen = s.bar[half]!;
    for (let i = half; i < s.bar.length; i++) s.bar[i] = { ...s.bar[i]!, x: frozen.x, y: frozen.y - 200, tracked: true };
    const r = analyze({ ...s, skill: loadSkill() });
    expect(r.quality.issues.join(' ')).toMatch(/Discarded \d+ bar position/);
    const rep2 = r.findings.find((f) => f.criterionId === 'bar_over_midfoot' && f.rep === 2)!;
    expect(rep2.status).toBe('cannot_assess');
  });

  it('keeps a bar track that moves with the body', () => {
    const r = analyze({ ...syntheticSquat(), skill: loadSkill() });
    expect(r.quality.issues.join(' ')).not.toMatch(/Discarded/);
  });
});
