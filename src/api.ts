// Small fetch wrapper: every server call has a timeout and a readable error.
import { skillSchema, type Skill } from './skill/schema';

export class ApiError extends Error {}

export async function fetchJson<T>(url: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') throw new ApiError('The server took too long to respond. Please try again.');
    throw new ApiError('Could not reach the Squat Check server. Make sure it is running (npm run dev), then reload the page.');
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiError(
      res.ok ? 'The server sent an unreadable response.' : `The server is not responding correctly (HTTP ${res.status}). Make sure it is running, then reload.`,
    );
  }
  if (!res.ok) {
    const msg = (body as { error?: unknown }).error;
    throw new ApiError(typeof msg === 'string' ? msg : `Request failed (HTTP ${res.status}).`);
  }
  return body as T;
}

export interface CoachStatus {
  /** The server has its own key configured (.env). */
  serverKey: boolean;
  provider: 'gemini' | 'anthropic' | null;
  model: string | null;
}

export async function getSkill(): Promise<{ skill: Skill; coach: CoachStatus }> {
  const j = await fetchJson<{ skill: unknown; coach: CoachStatus }>('/api/skill');
  const parsed = skillSchema.safeParse(j.skill);
  if (!parsed.success) throw new ApiError('The standards file on the server is invalid.');
  return { skill: parsed.data, coach: j.coach };
}
