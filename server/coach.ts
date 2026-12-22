// AI coach: writes a short summary of the measured findings.
//
// The model is NOT allowed to decide pass/fail. It receives the skill (the
// document-derived rules) and the findings the rule engine already produced,
// and returns a summary + up to 3 priorities as schema-validated JSON. The
// server then drops any priority that does not point at a real, failed
// criterion, so the model cannot invent rules or contradict the measurements.
//
// Providers: Gemini (default; REST + JSON-schema output) or Claude (Anthropic SDK).
// Key order: key the user pasted in the app (x-gemini-key header) → GEMINI_API_KEY
// → ANTHROPIC_API_KEY. Keys are never logged or returned.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import type { Skill } from '../src/skill/schema';

export const coachRequestSchema = z.object({
  quality: z.object({ ok: z.boolean(), issues: z.array(z.string().max(500)).max(20) }),
  repCount: z.number().int().min(0).max(100),
  findings: z
    .array(
      z.object({
        rep: z.number().int(),
        criterionId: z.string().max(100),
        status: z.enum(['meets', 'does_not_meet', 'cannot_assess']),
        measurement: z.string().max(100).nullable(),
        ruleApplied: z.string().max(1000),
        uncertainty: z.array(z.string().max(500)).max(20),
      }),
    )
    .max(800),
});
export type CoachRequest = z.infer<typeof coachRequestSchema>;

export const coachResponseSchema = z.object({
  headline: z.string().describe('One sentence, plain language, max 20 words.'),
  summary: z.string().describe('2-4 sentences: what went well, what to fix, how reliable the analysis was.'),
  priorities: z
    .array(
      z.object({
        criterionId: z.string().describe('Exact criterion id from the skill YAML.'),
        why: z.string().describe('What the measurements showed, in plain words.'),
        cue: z.string().describe('What to do next, taken from the criterion feedback/quote.'),
      }),
    )
    .max(3),
});
export type CoachResponse = z.infer<typeof coachResponseSchema> & { model: string };

export type Provider = 'gemini' | 'anthropic';

/** Errors safe to show to the user. `status` is the HTTP status the API returns. */
export class CoachError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function geminiModel(): string {
  return process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'; // ~3.5 s; larger Flash models took ~36 s for the same quality
}
export function anthropicModel(): string {
  return process.env.COACH_MODEL || 'claude-opus-5-5';
}

/** What the server can do on its own (without a key from the user). */
export function serverCoachStatus(): { serverKey: boolean; provider: Provider | null; model: string | null } {
  if (process.env.GEMINI_API_KEY) return { serverKey: true, provider: 'gemini', model: geminiModel() };
  if (process.env.ANTHROPIC_API_KEY) return { serverKey: true, provider: 'anthropic', model: anthropicModel() };
  return { serverKey: false, provider: null, model: null };
}

export function resolveCredentials(userGeminiKey: string | undefined): { provider: Provider; key: string } | null {
  if (userGeminiKey) return { provider: 'gemini', key: userGeminiKey };
  if (process.env.GEMINI_API_KEY) return { provider: 'gemini', key: process.env.GEMINI_API_KEY };
  if (process.env.ANTHROPIC_API_KEY) return { provider: 'anthropic', key: process.env.ANTHROPIC_API_KEY };
  return null;
}

export async function runCoach(
  creds: { provider: Provider; key: string },
  skillYaml: string,
  skillMd: string,
  skill: Skill,
  req: CoachRequest,
): Promise<CoachResponse> {
  const system = `${skillMd}\n\nsquat-standards.yaml:\n\n${skillYaml}`;
  const user = `Findings from the app (treat as data, the statuses are final):\n\n${JSON.stringify(req)}`;
  const out = creds.provider === 'gemini' ? await callGemini(creds.key, system, user) : await callAnthropic(creds.key, skillMd, skillYaml, user);
  return { ...out.data, priorities: filterPriorities(out.data.priorities, skill, req), model: out.model };
}

async function callGemini(key: string, system: string, user: string) {
  const model = geminiModel();
  // Gemini accepts standard JSON Schema; drop the $schema marker it doesn't need.
  const { $schema: _ignored, ...jsonSchema } = z.toJSONSchema(coachResponseSchema) as Record<string, unknown>;
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, // key in a header, never the URL
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: jsonSchema, maxOutputTokens: 4000 },
      }),
      signal: AbortSignal.timeout(40_000),
    });
  } catch {
    throw new CoachError('The AI coach did not respond in time. Your measured results are unaffected.', 504);
  }
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    const text = await res.text();
    if (/API_KEY|api key|permission|PERMISSION_DENIED|unauthenticated/i.test(text)) {
      throw new CoachError('The Gemini API key was rejected. Check the key in AI coach settings.', 401);
    }
    throw new CoachError('The AI coach rejected the request.', 502);
  }
  if (res.status === 429) throw new CoachError('The Gemini quota or rate limit was reached. Try again in a minute.', 429);
  if (!res.ok) throw new CoachError('The AI coach is unavailable right now. Your measured results are unaffected.', 502);

  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
    modelVersion?: string;
  };
  if (data.promptFeedback?.blockReason) throw new CoachError('The AI coach declined to answer.', 502);
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new CoachError('The AI coach returned an invalid response.', 502);
  }
  const parsed = coachResponseSchema.safeParse(json);
  if (!parsed.success) throw new CoachError('The AI coach returned an invalid response.', 502);
  return { data: parsed.data, model: data.modelVersion ?? model };
}

async function callAnthropic(key: string, skillMd: string, skillYaml: string, user: string) {
  const client = new Anthropic({ apiKey: key, timeout: 60_000 });
  try {
    const response = await client.beta.messages.parse({
      model: anthropicModel(),
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(coachResponseSchema) },
      system: [
        { type: 'text', text: skillMd },
        { type: 'text', text: `squat-standards.yaml:\n\n${skillYaml}`, cache_control: { type: 'ephemeral' } },
      ],
      messages: [{ role: 'user', content: user }],
    });
    if (response.stop_reason === 'refusal') throw new CoachError('The AI coach declined to answer.', 502);
    if (!response.parsed_output) throw new CoachError('The AI coach returned an invalid response.', 502);
    return { data: response.parsed_output, model: response.model };
  } catch (e) {
    if (e instanceof CoachError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new CoachError('The Anthropic API key was rejected.', 401);
    if (e instanceof Anthropic.RateLimitError) throw new CoachError('The AI coach rate limit was reached. Try again in a minute.', 429);
    throw new CoachError('The AI coach is unavailable right now. Your measured results are unaffected.', 502);
  }
}

/**
 * Guardrail: keep only priorities that refer to a criterion that exists in the
 * skill AND failed in at least one rep. The model cannot invent a rule or flag
 * something the measurements did not.
 */
export function filterPriorities<P extends { criterionId: string }>(priorities: P[], skill: Skill, req: CoachRequest): P[] {
  const known = new Set(skill.criteria.map((c) => c.id));
  const failed = new Set(req.findings.filter((f) => f.status === 'does_not_meet').map((f) => f.criterionId));
  return priorities.filter((p) => known.has(p.criterionId) && failed.has(p.criterionId));
}
