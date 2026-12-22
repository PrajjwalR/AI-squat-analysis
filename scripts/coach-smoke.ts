// Live smoke test of the AI coach (uses GEMINI_API_KEY from .env; costs a fraction of a cent).
// Usage: npx tsx scripts/coach-smoke.ts [model ...]
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { runCoach, type CoachRequest } from '../server/coach';
import { loadSkill } from '../server/index';

const req: CoachRequest = {
  quality: { ok: true, issues: [] },
  repCount: 2,
  findings: [
    { rep: 1, criterionId: 'depth', status: 'does_not_meet', measurement: '-0.35 thigh-lengths', ruleApplied: 'Document: hip crease below top of patella', uncertainty: [] },
    { rep: 2, criterionId: 'depth', status: 'meets', measurement: '+0.10 thigh-lengths', ruleApplied: 'Document: hip crease below top of patella', uncertainty: [] },
    { rep: 1, criterionId: 'back_angle_bottom', status: 'does_not_meet', measurement: '72°', ruleApplied: 'Document: about 45. App assumption: ±15', uncertainty: [] },
    { rep: 2, criterionId: 'bar_over_midfoot', status: 'cannot_assess', measurement: null, ruleApplied: '', uncertainty: ['bar not tracked'] },
  ],
};

const { yaml, skill } = await loadSkill();
const md = await readFile('skill/SKILL.md', 'utf8');
for (const model of process.argv.slice(2).length ? process.argv.slice(2) : [undefined]) {
  if (model) process.env.GEMINI_MODEL = model;
  const t0 = Date.now();
  try {
    const out = await runCoach({ provider: 'gemini', key: process.env.GEMINI_API_KEY! }, yaml, md, skill, req);
    console.log(`${out.model}: ${((Date.now() - t0) / 1000).toFixed(1)}s`, JSON.stringify(out));
  } catch (e) {
    console.log(`${model}: FAILED after ${((Date.now() - t0) / 1000).toFixed(1)}s: ${(e as Error).message}`);
  }
}
