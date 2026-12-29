import { compareIp } from '@/lib/domain';
import type { DeviceStat, ExitStat } from '@/stores/deviceStats';

/** URL value for the router itself, whose address in the stores is ''. */
export const ROUTER = 'core';
export const deviceParam = (ip: string) => ip || ROUTER;
type Names = Readonly<Record<string, string>>;

/** Addresses behind a URL value: an ip (with every address of the same name) or a name. */
export function addressesOf(param: string, names: Names): Set<string> {
  if (param === ROUTER) return new Set(['']);
  const own = Object.keys(names).includes(param); // `?ip=__proto__` in a link must not find anything
  const name = own ? names[param]! : param;
  const same = Object.keys(names).filter((ip) => names[ip] === name);
  return new Set(own || !same.length ? [param, ...same] : same);
}

export interface SiteRow extends ExitStat { site: string; exits: string[]; last: number; rule: string }
export interface ExitRow extends ExitStat { exit: string; /** 0..1 of bytes, or of connections when nothing was transferred */ share: number }
export interface Device {
  key: string; name: string; ips: string[]; router: boolean; named: boolean;
  up: number; down: number; count: number; active: number; upSpeed: number; downSpeed: number; firstSeen: number; lastSeen: number;
  exits: ExitRow[]; trimmed: boolean;
}
export function mergeDevices(stats: ReadonlyMap<string, DeviceStat>, names: Names, routerName: string): Device[] {
  const groups = new Map<string, string[]>();
  const add = (ip: string) => { const k = names[ip] ? `n:${names[ip]}` : `i:${ip}`; const g = groups.get(k); if (!g) groups.set(k, [ip]); else if (!g.includes(ip)) g.push(ip); };
  for (const ip of stats.keys()) add(ip);
  for (const ip of Object.keys(names)) add(ip);
  return [...groups.values()].map((ips) => {
    ips.sort(compareIp);
    const ip = ips[0]!;
    const d: Device = { key: deviceParam(ip), name: names[ip] ?? (ip || routerName), ips, router: ips.includes(''), named: !!names[ip], up: 0, down: 0, count: 0, active: 0, upSpeed: 0, downSpeed: 0, firstSeen: 0, lastSeen: 0, exits: [], trimmed: false };
    const exits = new Map<string, ExitRow>();
    for (const a of ips) {
      const s = stats.get(a); if (!s) continue;
      d.up += s.up; d.down += s.down; d.count += s.count; d.active += s.active; d.upSpeed += s.upSpeed; d.downSpeed += s.downSpeed; d.trimmed ||= s.trimmed;
      d.firstSeen = d.firstSeen ? Math.min(d.firstSeen, s.firstSeen) : s.firstSeen; d.lastSeen = Math.max(d.lastSeen, s.lastSeen);
      for (const [exit, e] of s.exits) { const x = exits.get(exit) ?? { exit, up: 0, down: 0, count: 0, share: 0 }; x.up += e.up; x.down += e.down; x.count += e.count; exits.set(exit, x); }
    }
    const total = d.up + d.down;
    d.exits = [...exits.values()].map((e) => ({ ...e, share: total ? (e.up + e.down) / total : d.count ? e.count / d.count : 0 })).sort((a, b) => b.share - a.share || b.count - a.count || a.exit.localeCompare(b.exit));
    return d;
  });
}
/** Sites of a device, most traffic first; `exit` narrows to one exit. */
export function sitesOf(stats: ReadonlyMap<string, DeviceStat>, ips: readonly string[], exit = ''): SiteRow[] {
  const m = new Map<string, SiteRow>();
  for (const ip of ips) for (const p of stats.get(ip)?.pairs.values() ?? []) {
    if (exit && p.exit !== exit) continue;
    const r = m.get(p.site);
    if (!r) m.set(p.site, { site: p.site, exits: [p.exit], up: p.up, down: p.down, count: p.count, last: p.last, rule: p.rule });
    else { r.up += p.up; r.down += p.down; r.count += p.count; if (p.last > r.last) { r.last = p.last; r.rule = p.rule; } if (!r.exits.includes(p.exit)) r.exits.push(p.exit); }
  }
  return [...m.values()].sort((a, b) => b.up + b.down - a.up - a.down || b.count - a.count || a.site.localeCompare(b.site));
}
export type DeviceSort = 'speed' | 'traffic' | 'connections' | 'name';
export function sortDevices(list: Device[], by: DeviceSort): Device[] {
  const name = (a: Device, b: Device) => Number(b.named) - Number(a.named) || (a.named ? a.name.localeCompare(b.name) : compareIp(a.ips[0]!, b.ips[0]!));
  const val = (d: Device) => (by === 'speed' ? d.upSpeed + d.downSpeed : by === 'traffic' ? d.up + d.down : d.active);
  return [...list].sort((a, b) => (by === 'name' ? 0 : val(b) - val(a)) || name(a, b));
}
/** Keep the previous order while the user is pointing at the list; newcomers go last. */
export function keepOrder<T>(prev: readonly string[], next: T[], key: (x: T) => string): T[] {
  const at = new Map(prev.map((k, i) => [k, i]));
  return next.map((x, i) => ({ x, r: at.get(key(x)) ?? prev.length + i })).sort((a, b) => a.r - b.r).map((o) => o.x);
}
export const isTunAddress = (ip: string) => /^198\.1[89]\./.test(ip);
/** Last 64 bits of an IPv6 address. They often stay the same when only the provider prefix changes. */
export function interfaceId(ip: string): string {
  if (!ip.includes(':')) return '';
  const [head = '', tail] = ip.toLowerCase().split('%')[0]!.split('::');
  const h = head ? head.split(':') : []; const t = tail ? tail.split(':') : [];
  const full = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return full.length === 8 ? full.slice(4).map((x) => x.replace(/^0+(?=.)/, '')).join(':') : '';
}
/** A named device that already has an address with the same ending. */
export function likelyOwner(ip: string, names: Names): string | undefined {
  const id = interfaceId(ip); if (!id) return undefined;
  const hit = Object.keys(names).find((a) => a !== ip && interfaceId(a) === id);
  return hit && names[hit];
}
