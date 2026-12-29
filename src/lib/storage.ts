/** localStorage that never throws (private mode, sandboxed frames, full quota). */
const memory = new Map<string, string>();
const PREFIX = 'meridian:';
/** Keys whose last write was refused -> what was stored then. Until another tab stores something else, the copy in memory is newer. */
const unsaved = new Map<string, string | null>();
export function readJson<T>(key: string, fallback: T): T {
  try {
    const stored = localStorage.getItem(PREFIX + key);
    const raw = unsaved.has(key) && unsaved.get(key) === stored ? memory.get(key) : stored ?? memory.get(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    const raw = memory.get(key);
    try { return raw == null ? fallback : (JSON.parse(raw) as T); } catch { return fallback; }
  }
}
export function writeJson(key: string, value: unknown) {
  const raw = JSON.stringify(value);
  memory.set(key, raw);
  try { localStorage.setItem(PREFIX + key, raw); unsaved.delete(key); } catch { try { unsaved.set(key, localStorage.getItem(PREFIX + key)); } catch { /* kept in memory for this tab */ } }
}
export function removeKey(key: string) {
  memory.delete(key); unsaved.delete(key);
  try { localStorage.removeItem(PREFIX + key); } catch { /* noop */ }
}
