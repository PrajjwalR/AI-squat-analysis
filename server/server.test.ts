import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { skillSchema } from '../src/skill/schema';
import { filterPriorities, type CoachRequest } from './coach';
import { createApp, loadSkill } from './index';

const skill = skillSchema.parse(parse(readFileSync('skill/squat-standards.yaml', 'utf8')));
const finding = (criterionId: string, status: 'meets' | 'does_not_meet' | 'cannot_assess') => ({
  rep: 1, criterionId, status, measurement: null, ruleApplied: '', uncertainty: [],
});

describe('AI coach guardrail', () => {
  it('drops priorities for invented criteria or criteria that did not fail', () => {
    const req: CoachRequest = {
      quality: { ok: true, issues: [] },
      repCount: 1,
      findings: [finding('depth', 'does_not_meet'), finding('back_angle_bottom', 'meets')],
    };
    const kept = filterPriorities(
      [{ criterionId: 'depth' }, { criterionId: 'back_angle_bottom' }, { criterionId: 'brace_your_core' }],
      skill,
      req,
    );
    expect(kept.map((p) => p.criterionId)).toEqual(['depth']);
  });
});

describe('API', () => {
  it('loads and validates the skill from disk', async () => {
    const { skill: s } = await loadSkill();
    expect(s.criteria.length).toBeGreaterThan(5);
  });

  it('GET /api/skill returns the skill', async () => {
    const server = createApp().listen(0);
    const port = (server.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/skill`);
      const body = await res.json();
      expect(res.status).toBe(200);
      expect(body.skill.skill).toBe('squat-standards');
      expect(body.coach).toHaveProperty('serverKey');
      expect(JSON.stringify(body)).not.toMatch(/AQ\.|AIza/); // never return a key
    } finally {
      server.close();
    }
  });

  it('POST /api/coach asks for a key when none is configured', async () => {
    const saved = { a: process.env.ANTHROPIC_API_KEY, g: process.env.GEMINI_API_KEY };
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const server = createApp().listen(0);
    const port = (server.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/coach`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      expect(res.status).toBe(401);
      expect((await res.json()).needsKey).toBe(true);
    } finally {
      server.close();
      if (saved.a) process.env.ANTHROPIC_API_KEY = saved.a;
      if (saved.g) process.env.GEMINI_API_KEY = saved.g;
    }
  });

  it('uses the key from the request header before the server key', async () => {
    const { resolveCredentials } = await import('./coach');
    process.env.GEMINI_API_KEY = 'server-key-xxxxxxxxxxxxxxxx';
    expect(resolveCredentials('user-key-yyyyyyyyyyyyyyyyyy')).toEqual({ provider: 'gemini', key: 'user-key-yyyyyyyyyyyyyyyyyy' });
    expect(resolveCredentials(undefined)?.key).toBe('server-key-xxxxxxxxxxxxxxxx');
    delete process.env.GEMINI_API_KEY;
  });
});
