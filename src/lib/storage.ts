/** localStorage that never throws (private mode, sandboxed frames, full quota). */
const memory = new Map<string, string>();
/** Keys whose last write was refused: what localStorage holds for them is older than `memory`. */
const unsaved = new Set<string>();
const PREFIX = 'meridian:';
export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = (unsaved.has(key) ? null : localStorage.getItem(PREFIX + key)) ?? memory.get(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    const raw = memory.get(key);
    try { return raw == null ? fallback : (JSON.parse(raw) as T); } catch { return fallback; }
  }
}
export function writeJson(key: string, value: unknown) {
  const raw = JSON.stringify(value);
  memory.set(key, raw);
  try { localStorage.setItem(PREFIX + key, raw); unsaved.delete(key); } catch { unsaved.add(key); /* kept in memory for this tab */ }
}
export function removeKey(key: string) {
  memory.delete(key); unsaved.delete(key);
  try { localStorage.removeItem(PREFIX + key); } catch { /* noop */ }
}
