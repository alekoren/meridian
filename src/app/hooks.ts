import { useEffect, useMemo, useRef, useState } from 'react';
import { cleanIp } from '@/lib/domain';
import { useSettings } from '@/stores/settings';

/** Runs `fn` now and every `ms` while the page is visible; again at once when it becomes visible. */
export function usePolling(fn: () => void, ms: number, enabled = true) {
  const f = useRef(fn); f.current = fn;
  useEffect(() => {
    if (!enabled) return;
    const run = () => { if (document.visibilityState === 'visible') f.current(); };
    run(); const t = setInterval(run, ms); document.addEventListener('visibilitychange', run);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', run); };
  }, [ms, enabled]);
}
export function useMedia(q: string) {
  const [v, set] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q); const f = () => set(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [q]);
  return v;
}
/** For scripted scrolling: CSS cannot switch it off. */
export const glide = (): ScrollBehavior => (document.documentElement.dataset.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
export const usePhone = () => useMedia('(max-width: 699px)');
/** ip -> user-given name or the ip itself, '' -> the router, told apart from a device that has the same name. Use everywhere a source address is shown. */
export function useDeviceName() {
  const names = useSettings((s) => s.deviceNames); const ru = useSettings((s) => s.lang) === 'ru';
  return useMemo(() => (ip: string) => { const k = cleanIp(ip); const n = names[k]; if (k) return typeof n === 'string' ? n : k; const own = ru ? 'Роутер' : 'Router'; return Object.values(names).includes(own) ? `${own} (${ru ? 'ядро' : 'core'})` : own; }, [names, ru]);
}
/** Text -> matcher. Space = AND, leading "-" excludes, /re/ = regex. An invalid regex sets `invalid` instead of silently matching all. */
export function compileFilter(q: string): { test: (s: string) => boolean; invalid: boolean } {
  const s = q.trim();
  if (!s) return { test: () => true, invalid: false };
  if (s.length > 2 && s.startsWith('/') && s.endsWith('/')) { try { const r = new RegExp(s.slice(1, -1), 'i'); return { test: (x) => r.test(x), invalid: false }; } catch { return { test: () => false, invalid: true }; } }
  const parts = s.toLowerCase().split(/\s+/);
  return { invalid: false, test: (x) => { const l = x.toLowerCase(); return parts.every((p) => (p.length > 1 && p.startsWith('-') ? !l.includes(p.slice(1)) : l.includes(p))); } };
}
export const useFilter = (q: string) => useMemo(() => compileFilter(q), [q]);
/** false in view-only mode: hide or disable anything that changes the core */
export const useCanWrite = () => !useSettings((s) => s.viewOnly);
