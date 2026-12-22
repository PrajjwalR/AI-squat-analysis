// Small API server.
//   GET  /api/health  → liveness check for hosting platforms
//   GET  /api/skill   → the skill, re-read from disk on every request, so edits
//                       to skill/squat-standards.yaml apply on the next analysis
//   POST /api/coach   → optional AI summary (server key from .env, or the
//                       user's own Gemini key in the x-gemini-key header)
// In production it also serves the built frontend from dist/.
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { skillSchema, type Skill } from '../src/skill/schema';
import { CoachError, coachRequestSchema, resolveCredentials, runCoach, serverCoachStatus } from './coach';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Locally the skill sits next to server/; in a bundled serverless function
// (Vercel) the included files live under the working directory instead.
const skillDir = [path.join(root, 'skill'), path.join(process.cwd(), 'skill')].find((d) => existsSync(path.join(d, 'squat-standards.yaml'))) ?? path.join(root, 'skill');
const SKILL_YAML = path.join(skillDir, 'squat-standards.yaml');
const SKILL_MD = path.join(skillDir, 'SKILL.md');

export async function loadSkill(): Promise<{ yaml: string; skill: Skill }> {
  const yaml = await readFile(SKILL_YAML, 'utf8');
  let raw: unknown;
  try {
    raw = parseYaml(yaml);
  } catch (e) {
    throw new Error(`skill/squat-standards.yaml is not valid YAML: ${(e as Error).message.split('\n')[0]}`);
  }
  const result = skillSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`skill/squat-standards.yaml is invalid: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return { yaml, skill: result.data };
}

/** Minimal in-memory rate limit for the paid AI endpoint (per IP, per minute). */
function rateLimit(maxPerMinute: number) {
  const hits = new Map<string, { count: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const ip = req.ip ?? 'unknown';
    const entry = hits.get(ip);
    if (!entry || entry.reset < now) hits.set(ip, { count: 1, reset: now + 60_000 });
    else if (++entry.count > maxPerMinute) {
      res.status(429).json({ error: 'Too many AI coach requests. Please wait a minute.' });
      return;
    }
    next();
  };
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // correct client IPs behind a hosting proxy
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/skill', async (_req, res) => {
    try {
      const { skill } = await loadSkill();
      res.json({ skill, coach: serverCoachStatus() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/coach', rateLimit(10), async (req, res) => {
    const userKey = req.get('x-gemini-key')?.trim() || undefined;
    if (userKey && (userKey.length < 20 || userKey.length > 200)) {
      res.status(400).json({ error: 'That does not look like a valid Gemini API key.' });
      return;
    }
    const creds = resolveCredentials(userKey);
    if (!creds) {
      res.status(401).json({ error: 'Add a Gemini API key to get an AI coach summary.', needsKey: true });
      return;
    }
    const parsed = coachRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid findings payload.' });
      return;
    }
    try {
      const { yaml, skill } = await loadSkill();
      const md = await readFile(SKILL_MD, 'utf8');
      res.json(await runCoach(creds, yaml, md, skill, parsed.data));
    } catch (err) {
      if (err instanceof CoachError) {
        res.status(err.status).json({ error: err.message, needsKey: err.status === 401 });
        return;
      }
      console.error('coach failed:', (err as Error).name); // never log keys or payloads
      res.status(502).json({ error: 'The AI coach is unavailable right now. Your measured results are unaffected.' });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  if (process.env.NODE_ENV === 'production') {
    const dist = path.join(root, 'dist');
    app.use('/models', express.static(path.join(dist, 'models'), { maxAge: '30d', immutable: true }));
    app.use('/wasm', express.static(path.join(dist, 'wasm'), { maxAge: '30d', immutable: true }));
    app.use('/assets', express.static(path.join(dist, 'assets'), { maxAge: '1y', immutable: true }));
    app.use(express.static(dist, { maxAge: 0 }));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const port = Number(process.env.PORT || 8787);
  // Production hosts need 0.0.0.0; local dev stays on loopback.
  const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
  const status = serverCoachStatus();
  createApp().listen(port, host, () =>
    console.log(`Squat Check API on http://${host}:${port} · AI coach: ${status.serverKey ? `${status.provider} (${status.model})` : 'off (no server key; users can add their own)'}`),
  );
}
