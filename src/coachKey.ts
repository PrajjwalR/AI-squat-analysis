// A Gemini key the user pastes into the "AI coach" dialog. It lives in this
// browser tab only (sessionStorage, cleared when the tab closes), and is sent
// only in the header of the coach request. The server never stores or logs it.
const STORAGE_KEY = 'squatcheck.geminiKey';
let memory: string | null = null;
const listeners = new Set<() => void>();

export function getUserKey(): string | null {
  if (memory) return memory;
  try {
    memory = sessionStorage.getItem(STORAGE_KEY);
  } catch {
    // storage blocked (private mode etc.): memory only
  }
  return memory;
}

export function setUserKey(key: string | null) {
  memory = key?.trim() || null;
  try {
    if (memory) sessionStorage.setItem(STORAGE_KEY, memory);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  listeners.forEach((l) => l());
}

export function subscribeUserKey(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
