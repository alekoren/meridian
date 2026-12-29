import type { Conn } from '@/stores/connections';

/** One pass over open connections gives every "who / where / through what" list on the screen. */
export interface LiveRow { key: string; /** bytes per second as displayed: changes only together with the order */ rate: number; /** smoothed value behind it */ raw: number; bytes: number; conns: number; /** exit carrying most of the bytes */ exit: string; /** device with most of the bytes */ device: string }
export interface GroupLoad { rate: number; conns: number }
export interface Live { devices: LiveRow[]; sites: LiveRow[]; groups: Map<string, GroupLoad>; conns: number; tick: number }
const ALPHA = 0.35;
type Acc = LiveRow & { exits: Map<string, number>; devs: Map<string, number> };
const top = (m: Map<string, number>) => { let k = ''; let v = -1; for (const [x, n] of m) if (n > v) { k = x; v = n; } return k; };

function rank(acc: Map<string, Acc>, prev: LiveRow[] | undefined, resort: boolean): LiveRow[] {
  const old = new Map(prev?.map((r, i) => [r.key, { r, i }]));
  const rows = [...acc.values()].map((a): LiveRow => { const o = old.get(a.key)?.r; let raw = o ? o.raw + (a.raw - o.raw) * ALPHA : a.raw; if (raw < 1) raw = 0; return { key: a.key, raw, rate: resort || !o ? raw : o.rate, bytes: a.bytes, conns: a.conns, exit: top(a.exits), device: top(a.devs) }; });
  // Idle rows show their volume, so they are ordered by it.
  if (resort || !prev?.length) return rows.sort((a, b) => b.rate - a.rate || b.bytes - a.bytes || a.key.localeCompare(b.key));
  // Newcomers wait for the next refresh instead of standing out of order.
  return rows.filter((r) => old.has(r.key)).sort((a, b) => old.get(a.key)!.i - old.get(b.key)!.i);
}
/** Speeds and order change together every second tick, never while `frozen` (a finger is down): the list always matches its numbers and rows do not run away. */
export function aggregate(active: readonly Conn[], nameOf: (ip: string) => string, prev: Live | null, frozen = false): Live {
  const devices = new Map<string, Acc>(); const sites = new Map<string, Acc>(); const groups = new Map<string, GroupLoad>();
  const add = (m: Map<string, Acc>, key: string, c: Conn, dev: string) => {
    let a = m.get(key); if (!a) m.set(key, (a = { key, rate: 0, raw: 0, bytes: 0, conns: 0, exit: '', device: '', exits: new Map(), devs: new Map() }));
    const v = c.upload + c.download; a.raw += c.upSpeed + c.downSpeed; a.bytes += v; a.conns++; a.exits.set(c.exit, (a.exits.get(c.exit) ?? 0) + v); a.devs.set(dev, (a.devs.get(dev) ?? 0) + v);
  };
  for (const c of active) {
    const dev = nameOf(c.device); add(devices, dev, c, dev); add(sites, c.site, c, dev);
    for (const g of c.chains) { const x = groups.get(g); if (x) { x.rate += c.upSpeed + c.downSpeed; x.conns++; } else groups.set(g, { rate: c.upSpeed + c.downSpeed, conns: 1 }); }
  }
  const tick = (prev?.tick ?? -1) + 1; const resort = !frozen && tick % 2 === 0;
  return { devices: rank(devices, prev?.devices, resort), sites: rank(sites, prev?.sites, resort), groups, conns: active.length, tick };
}

export const WIDGETS = ['traffic', 'core', 'groups', 'devices', 'sites', 'ip'] as const;
export type WidgetId = (typeof WIDGETS)[number];
/** Saved order may be old, partial or contain unknown ids. */
export const orderWidgets = (saved: readonly string[]): WidgetId[] => { const known = [...new Set(saved)].filter((x): x is WidgetId => (WIDGETS as readonly string[]).includes(x)); return [...known, ...WIDGETS.filter((w) => !known.includes(w))]; };
export const moveWidget = (order: WidgetId[], id: WidgetId, by: 1 | -1): WidgetId[] => { const i = order.indexOf(id); const j = i + by; if (i < 0 || j < 0 || j >= order.length) return order; const o = [...order]; [o[i], o[j]] = [o[j]!, o[i]!]; return o; };

/** Groups on the overview: the user's own list, else favourites, then config order. */
export function pickGroups(o: { groups: string[]; hidden: (g: string) => boolean; favorites: string[]; chosen: string[] | null; mode: string; max?: number }): string[] {
  const real = o.groups.filter((g) => g !== 'GLOBAL'); const has = new Set(o.groups);
  const fav = o.favorites.filter((g) => has.has(g)); const base = o.chosen ? o.chosen.filter((g) => has.has(g)) : [...fav, ...real.filter((g) => !o.hidden(g) && !fav.includes(g))].slice(0, o.max ?? 6);
  const list = o.chosen ? [...fav.filter((g) => base.includes(g)), ...base.filter((g) => !fav.includes(g))] : base;
  return o.mode === 'global' && has.has('GLOBAL') ? ['GLOBAL', ...list.filter((g) => g !== 'GLOBAL')] : list.filter((g) => g !== 'GLOBAL');
}
