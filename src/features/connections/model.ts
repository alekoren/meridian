import { cleanIp, isIp, siteOf } from '@/lib/domain';
import { toCsv } from '@/lib/format';
import type { Conn } from '@/stores/connections';
import { addressesOf } from '@/features/devices/model';

export const IDLE_MS = 120_000;
export const LONG_MS = 3_600_000;
/** Milliseconds without data, as observed by this panel (never more than it can know). */
export const idleFor = (c: Conn, now: number) => (c.closedAt ? 0 : Math.max(0, now - c.lastData));
export const ruleText = (c: Conn) => (c.rulePayload ? `${c.rule},${c.rulePayload}` : c.rule);
/** Group first, node last: the way traffic travels. */
export const chainText = (c: Conn) => [...c.chains].reverse().join(' → ');

/* ---------- filters ---------- */
export interface Filters { device: string; net: string; via: string; rule: string; host: string; state: string }
export const NOT_DIRECT = '-DIRECT';
const norm = (s: string) => s.toLowerCase().replace(/[-_\s]/g, '');
export function matcher(f: Filters, names: Readonly<Record<string, string>>, now: number): (c: Conn) => boolean {
  const tests: ((c: Conn) => boolean)[] = [];
  if (f.device) { const set = addressesOf(f.device, names); tests.push((c) => set.has(c.device)); }
  if (f.net) tests.push((c) => c.metadata.network === f.net);
  if (f.via === NOT_DIRECT) tests.push((c) => c.exit !== 'DIRECT');
  else if (f.via) tests.push((c) => c.chains.includes(f.via));
  if (f.rule) { const i = f.rule.indexOf(','); const type = norm(i < 0 ? f.rule : f.rule.slice(0, i)); const payload = i < 0 ? '' : f.rule.slice(i + 1); tests.push((c) => norm(c.rule) === type && c.rulePayload === payload); }
  if (f.host) { const h = f.host.toLowerCase(); tests.push((c) => { const t = c.target.toLowerCase(); return t === h || (!isIp(h) && t.endsWith(`.${h}`)) || cleanIp(c.metadata.destinationIP) === h; }); }
  if (f.state === 'idle') tests.push((c) => idleFor(c, now) >= IDLE_MS);
  return (c) => tests.every((t) => t(c));
}
/** Text the search looks through. Cached per connection: metadata objects are kept between snapshots. */
export function haystack(nameOf: (ip: string) => string): (c: Conn) => string {
  const cache = new WeakMap<object, string>();
  return (c) => {
    let s = cache.get(c.metadata);
    if (s === undefined) {
      const m = c.metadata;
      cache.set(m, (s = [m.host, m.sniffHost, cleanIp(m.destinationIP), m.destinationPort, m.sourceIP, nameOf(c.device), c.rule, c.rulePayload, m.process, m.processPath, m.network, m.type, m.inboundName, ...c.chains].filter(Boolean).join('\n').toLowerCase()));
    }
    return s;
  };
}

/* ---------- order ---------- */
export type SortKey = 'target' | 'device' | 'rule' | 'exit' | 'net' | 'downSpeed' | 'upSpeed' | 'download' | 'upload' | 'age' | 'closedAt' | 'ip' | 'port' | 'process' | 'inbound';
export interface Sort { key: SortKey; desc: boolean }
const collator = new Intl.Collator(undefined, { numeric: true });
export const NUMERIC = new Set<SortKey>(['downSpeed', 'upSpeed', 'download', 'upload', 'age', 'closedAt', 'port']);
export function sortConns(list: Conn[], sort: Sort, nameOf: (ip: string) => string): Conn[] {
  const { key } = sort; const sign = sort.desc ? -1 : 1;
  const tie = (a: Conn, b: Conn) => b.startMs - a.startMs || (a.id < b.id ? -1 : 1);
  if (NUMERIC.has(key)) {
    // age: small = opened recently, so it runs against the start time
    const v = (c: Conn) => (key === 'age' ? (c.closedAt ?? 0) - c.startMs : key === 'closedAt' ? c.closedAt ?? 0 : key === 'port' ? Number(c.metadata.destinationPort) : (c[key as 'download'] as number));
    return [...list].sort((a, b) => sign * (v(a) - v(b)) || tie(a, b));
  }
  const t = (c: Conn) => (key === 'device' ? nameOf(c.device) : key === 'rule' ? ruleText(c) : key === 'exit' ? chainText(c) : key === 'net' ? c.metadata.network : key === 'ip' ? cleanIp(c.metadata.destinationIP) : key === 'process' ? c.metadata.process : key === 'inbound' ? c.metadata.type : c.target);
  // rank distinct texts once: collator calls dominate otherwise
  const texts = new Map<string, number>(); const keys = list.map((c) => { const x = t(c); texts.set(x, 0); return x; });
  [...texts.keys()].sort(collator.compare).forEach((x, i) => texts.set(x, i));
  return list.map((c, i) => ({ c, r: texts.get(keys[i]!)! })).sort((a, b) => sign * (a.r - b.r) || tie(a.c, b.c)).map((x) => x.c);
}
/**
 * While the user points at the list or has scrolled into it, rows keep their places:
 * vanished ones stay (marked closed), new ones wait and are only counted.
 */
export function holdOrder(prev: readonly Conn[], next: readonly Conn[], live: ReadonlyMap<string, Conn>, now: number): { rows: Conn[]; fresh: number } {
  const shown = new Set<string>();
  const rows = prev.map((c) => { shown.add(c.id); return live.get(c.id) ?? (c.closedAt ? c : { ...c, upSpeed: 0, downSpeed: 0, closedAt: now }); });
  let fresh = 0; for (const c of next) if (!shown.has(c.id)) fresh++;
  return { rows, fresh };
}

/* ---------- groups ---------- */
export type GroupBy = '' | 'device' | 'site' | 'node' | 'rule';
export interface Group { key: string; label: string; conns: Conn[]; count: number; upSpeed: number; downSpeed: number; upload: number; download: number }
export function groupConns(rows: readonly Conn[], by: Exclude<GroupBy, ''>, nameOf: (ip: string) => string, sort: Sort, countClosed: boolean, prevOrder?: readonly string[]): Group[] {
  const m = new Map<string, Group>();
  for (const c of rows) {
    const key = by === 'device' ? nameOf(c.device) : by === 'site' ? c.site : by === 'node' ? c.chains[0] ?? '' : ruleText(c);
    let g = m.get(key); if (!g) m.set(key, (g = { key, label: key, conns: [], count: 0, upSpeed: 0, downSpeed: 0, upload: 0, download: 0 }));
    g.conns.push(c);
    if (c.closedAt && !countClosed) continue;
    g.count++; g.upSpeed += c.upSpeed; g.downSpeed += c.downSpeed; g.upload += c.upload; g.download += c.download;
  }
  const v = (g: Group) => (sort.key === 'downSpeed' || sort.key === 'upSpeed' || sort.key === 'download' || sort.key === 'upload' ? g[sort.key] : g.count);
  const rank = prevOrder && new Map(prevOrder.map((k, i) => [k, i]));
  const at = (g: Group) => rank?.get(g.key) ?? 1e9;
  return [...m.values()].sort((a, b) => at(a) - at(b) || v(b) - v(a) || collator.compare(a.key, b.key));
}

/* ---------- export ---------- */
/** The connection as the core sent it, without fields computed by the panel. */
export function rawConn(c: Conn): Record<string, unknown> {
  const { upSpeed, downSpeed, target, site, exit, device, startMs, lastData, closedAt, ...raw } = c;
  void [upSpeed, downSpeed, target, site, exit, device, startMs, lastData];
  return closedAt ? { ...raw, closedAt: new Date(closedAt).toISOString() } : raw;
}
export function connsToCsv(list: readonly Conn[], nameOf: (ip: string) => string): string {
  return toCsv(['start', 'closed', 'device', 'source_ip', 'source_port', 'host', 'sniffed_host', 'destination_ip', 'destination_port', 'network', 'inbound', 'rule', 'rule_payload', 'chain', 'process', 'upload_bytes', 'download_bytes'],
    list.map((c) => { const m = c.metadata; return [c.start, c.closedAt ? new Date(c.closedAt).toISOString() : '', nameOf(c.device), cleanIp(m.sourceIP), m.sourcePort, m.host, m.sniffHost, cleanIp(m.destinationIP), m.destinationPort, m.network, m.type, c.rule, c.rulePayload, chainText(c), m.process, c.upload, c.download]; }));
}

/* ---------- rule line for the config ---------- */
export type RuleKind = 'DOMAIN' | 'DOMAIN-SUFFIX' | 'IP-CIDR' | 'SRC-IP-CIDR' | 'PROCESS-NAME';
export const RULE_KINDS: RuleKind[] = ['DOMAIN-SUFFIX', 'DOMAIN', 'IP-CIDR', 'SRC-IP-CIDR', 'PROCESS-NAME'];
const cidr = (ip: string) => `${ip}/${ip.includes(':') ? 128 : 32}`;
const isFakeIp = (c: Conn, ip: string) => /^198\.1[89]\./.test(ip) || (c.metadata.dnsMode === 'fake-ip' && /^f[cd]/i.test(ip));
/** Opened by name: the address appears only after a rule has made the core resolve it, so an IP rule above that one never matches. */
export const resolvedLate = (c: Conn) => { const { host, dnsMode } = c.metadata; return !!host && !isIp(host) && (dnsMode === 'normal' || dnsMode === 'fake-ip'); };
/** Value for each rule type, '' when this connection cannot provide it. */
export function rulePayloadFor(c: Conn, kind: RuleKind): string {
  // The client chooses the host name. After a comma the core would read the rest as the target of the rule.
  const v = payloadFor(c, kind); return v.includes(',') ? '' : v;
}
function payloadFor(c: Conn, kind: RuleKind): string {
  // With a sniffed name the core compares domain rules with that one, whatever name the client asked for.
  const m = c.metadata; const host = m.sniffHost || m.host; const domain = host && !isIp(host) ? host.toLowerCase().replace(/\.$/, '') : '';
  const dst = cleanIp(m.destinationIP) || (isIp(m.host) ? m.host : '');
  switch (kind) {
    case 'DOMAIN': return domain;
    case 'DOMAIN-SUFFIX': return domain && siteOf(domain);
    case 'IP-CIDR': return dst && !isFakeIp(c, dst) ? cidr(dst) : '';
    case 'SRC-IP-CIDR': return c.device ? cidr(c.device.split('%')[0]!) : '';
    // The core splits a rule at commas and would refuse the whole config.
    case 'PROCESS-NAME': return m.process.includes(',') ? '' : m.process;
  }
}
/** Quoted when plain YAML would misread it. */
export const yamlText = (s: string) => (/: |:$| #|^\s|\s$|[\\"'\n\t]/.test(s) ? `'${s.replaceAll("'", "''")}'` : s);
/** One YAML list item for `rules:`. `source` limits the rule to one device address. */
export function yamlRule(kind: RuleKind, payload: string, target: string, source = ''): string {
  const tail = kind === 'IP-CIDR' ? ',no-resolve' : '';
  const s = source && kind !== 'SRC-IP-CIDR' ? `AND,((SRC-IP-CIDR,${source}),(${kind},${payload}${tail})),${target}` : `${kind},${payload},${target}${tail}`;
  return `- ${yamlText(s)}`;
}
