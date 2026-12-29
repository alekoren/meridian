import { useSyncExternalStore } from 'react';

export type Route = 'overview' | 'proxies' | 'connections' | 'devices' | 'rules' | 'analytics' | 'logs' | 'diagnostics' | 'core' | 'settings';
export const ROUTES: Route[] = ['overview', 'proxies', 'connections', 'devices', 'rules', 'analytics', 'logs', 'diagnostics', 'core', 'settings'];
export interface Location { route: Route; params: Readonly<Record<string, string>> }

let memory = ''; // set only while history refuses changes (sandboxed frames); otherwise Back to an address without a hash would be ignored
const raw = () => { try { return memory || location.hash; } catch { return memory; } };
let cached: { key: string; loc: Location } | null = null;
export function parse(hash: string): Location {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const name = path.split('/')[0] as Route;
  return { route: ROUTES.includes(name) ? name : 'overview', params: Object.fromEntries(new URLSearchParams(query)) };
}
const snapshot = () => { const key = raw(); if (cached?.key !== key) cached = { key, loc: parse(key) }; return cached!.loc; };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
if (typeof window !== 'undefined') addEventListener('hashchange', () => { memory = ''; emit(); });
export const href = (route: Route, params: Record<string, string | undefined> = {}) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries(params)) if (v) q.set(k, v); const s = q.toString(); return `#/${route}${s ? `?${s}` : ''}`; };
/** Go to a screen. `replace` keeps Back useful while filters change. */
export function navigate(route: Route, params: Record<string, string | undefined> = {}, replace = false) {
  const h = href(route, params); const moved = snapshot().route !== route;
  try { if (replace) history.replaceState(null, '', h); else history.pushState(null, '', h); memory = ''; } catch { memory = h; }
  emit();
  if (moved) scrollTo(0, 0);
}
export const useLocation = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, snapshot);
/** One URL parameter of the current screen as state (for filters that should be linkable). */
export function useParam(name: string): [string, (v: string) => void] {
  const { route, params } = useLocation();
  return [params[name] ?? '', (v) => navigate(route, { ...snapshot().params, [name]: v || undefined }, true)];
}
