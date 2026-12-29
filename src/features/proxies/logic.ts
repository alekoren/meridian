import type { Proxy, ProxyGroup, SubscriptionInfo } from '@/api/types';
import { canTest, isGroup, memberReading, splitKey } from '@/stores/proxies';
import type { Settings } from '@/stores/settings';

type View = { nodes: Record<string, Proxy>; index: Record<string, string[]> };
export interface Stats { total: number; ok: number; dead: number; unknown: number }
/** Counted on the given URL. Built-ins that cannot be tested (REJECT…) are left out of ok/dead/unknown. */
export function statsOf(v: View, keys: readonly string[], url: string): Stats {
  const s: Stats = { total: keys.length, ok: 0, dead: 0, unknown: 0 };
  for (const k of keys) { if (!canTest(k)) continue; const r = memberReading(v, k, url); if (r.ms === undefined || r.other) s.unknown++; else if (r.ms > 0) s.ok++; else s.dead++; }
  return s;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** Measured first (fast to slow), then never tested, then dead. Ties keep config order. */
const rank = (ms: number | undefined) => (ms === undefined ? 1e8 : ms <= 0 ? 1e9 : ms);
export function sortKeys(v: View, keys: readonly string[], url: string, by: Settings['proxySort'], favorites: ReadonlySet<string>): string[] {
  const rows = keys.map((k, i) => { const { name } = splitKey(k); return { k, i, name, fav: favorites.has(name) ? 0 : 1, r: by === 'latency' ? rank(memberReading(v, k, url).ms) : 0 }; });
  rows.sort((a, b) => a.fav - b.fav || (by === 'latency' ? a.r - b.r : by === 'name' ? collator.compare(a.name, b.name) : 0) || a.i - b.i);
  return rows.map((r) => r.k);
}
export const searchText = (key: string, p: Proxy | undefined) => { const { provider, name } = splitKey(key); return `${name} ${p?.type ?? ''} ${provider}`; };

export interface Section { id: string; keys: string[] }
/** Split members by where they come from. ids: "groups", "config", or "p:<provider>". Order of first appearance. */
export function sectionsOf(v: View, keys: readonly string[]): Section[] {
  const m = new Map<string, string[]>();
  for (const k of keys) { const { provider } = splitKey(k); const id = provider ? `p:${provider}` : isGroup(v.nodes[k]) ? 'groups' : 'config'; const l = m.get(id); if (l) l.push(k); else m.set(id, [k]); }
  return [...m].map(([id, list]) => ({ id, keys: list }));
}
export type Row = { kind: 'head'; id: string; count: number; open: boolean } | { kind: 'cells'; id: string; keys: string[] };
export function toRows(sections: Section[], cols: number, collapsed: ReadonlySet<string>): Row[] {
  const out: Row[] = [];
  for (const s of sections) {
    if (s.id) out.push({ kind: 'head', id: s.id, count: s.keys.length, open: !collapsed.has(s.id) });
    if (s.id && collapsed.has(s.id)) continue;
    for (let i = 0; i < s.keys.length; i += cols) out.push({ kind: 'cells', id: `${s.id}:${i}`, keys: s.keys.slice(i, i + cols) });
  }
  return out;
}

export interface SubView {
  used: number;
  /** undefined = unlimited or not reported: the core sends 0 for both */
  total?: number; left?: number; ratio?: number;
  /** unix ms; undefined = no expiry or not reported */
  expire?: number;
  /** whole days left, rounded up; negative or 0 = expired */
  days?: number;
  expired: boolean; exhausted: boolean;
}
const DAY = 86_400_000;
const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);
export function subscriptionView(i: SubscriptionInfo | undefined | null, now = Date.now()): SubView | null {
  if (!i) return null;
  const used = num(i.Upload) + num(i.Download); const total = num(i.Total); const expire = num(i.Expire) * 1000;
  if (!used && !total && !expire) return null;
  return {
    used, ...(total ? { total, left: Math.max(0, total - used), ratio: Math.min(1, used / total) } : {}),
    ...(expire ? { expire, days: expire > now ? Math.ceil((expire - now) / DAY) : -Math.floor((now - expire) / DAY) } : {}),
    expired: !!expire && expire <= now, exhausted: !!total && used >= total,
  };
}
/** Go's zero time and other pre-2000 values mean "never". */
export const realTime = (t: string | undefined) => { const n = Date.parse(t ?? ''); return n > 946_684_800_000 ? n : undefined; };
/** The core puts COMPATIBLE into a group that has no members; that behaves as a direct connection. */
export const isEmptyGroup = (g: ProxyGroup) => g.all.length === 0 || (g.all.length === 1 && g.all[0] === 'COMPATIBLE');
export type TypeKey = 'select' | 'auto' | 'fallback' | 'balance' | 'other';
export const groupKind = (t: string): TypeKey => (t === 'Selector' ? 'select' : t === 'URLTest' ? 'auto' : t === 'Fallback' ? 'fallback' : t === 'LoadBalance' ? 'balance' : 'other');
