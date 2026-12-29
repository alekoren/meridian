/**
 * Walks the rule list the way the core does (mihomo tunnel.match), in the browser, with three-valued logic.
 * null = cannot be known here: contents of rule sets and geo databases, sub-rules and the no-resolve flag
 * are not available through the API.
 */
import type { Proxy, RuleProvider } from '@/api/types';
import { resolveLeaf } from '@/stores/proxies';
import type { RuleRow } from '@/stores/rules';

/* ---------- addresses ---------- */
export interface Ip { v: 4 | 6; n: bigint }
export function parseIp(input: string): Ip | null {
  let s = input.trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) { const p = s.split('.').map(Number); return p.every((x) => x < 256) ? { v: 4, n: BigInt(((p[0]! * 256 + p[1]!) * 256 + p[2]!) * 256 + p[3]!) } : null; }
  if (!s.includes(':') || !/^[0-9a-f:.]+$/i.test(s)) return null;
  const tail = /:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) { const t = parseIp(tail[1]!); if (!t) return null; s = s.slice(0, -tail[1]!.length) + (t.n >> 16n).toString(16) + ':' + (t.n & 0xffffn).toString(16); }
  const halves = s.split('::'); if (halves.length > 2) return null;
  const a = halves[0] ? halves[0].split(':') : []; const b = halves[1] ? halves[1].split(':') : [];
  const gap = 8 - a.length - b.length; if (halves.length === 2 ? gap < 1 : gap !== 0) return null;
  const g = [...a, ...Array<string>(halves.length === 2 ? gap : 0).fill('0'), ...b];
  if (!g.every((x) => /^[0-9a-f]{1,4}$/i.test(x))) return null;
  return { v: 6, n: g.reduce((n, x) => (n << 16n) | BigInt(parseInt(x, 16)), 0n) };
}
/** null = not a CIDR */
export function inCidr(ip: Ip, cidr: string): boolean | null {
  const i = cidr.lastIndexOf('/'); const net = parseIp(i < 0 ? cidr : cidr.slice(0, i)); if (!net) return null;
  const size = net.v === 4 ? 32 : 128; const bits = i < 0 ? size : Number(cidr.slice(i + 1));
  if (!Number.isInteger(bits) || bits < 0 || bits > size) return null;
  if (net.v !== ip.v) return false;
  const sh = BigInt(size - bits); return ip.n >> sh === net.n >> sh;
}
function inSuffix(ip: Ip, p: string): boolean | null {
  const [a, b] = p.split('/'); const net = parseIp(a ?? ''); const bits = Number(b); if (!net || !Number.isInteger(bits)) return null;
  if (net.v !== ip.v) return false; const mask = (1n << BigInt(bits)) - 1n; return (ip.n & mask) === (net.n & mask);
}
const LAN = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16', '224.0.0.0/4', '0.0.0.0/32', 'fc00::/7', 'fe80::/10', '::1/128', '::/128', 'ff00::/8'];
export const isLan = (s: string) => { const ip = parseIp(s); return !!ip && LAN.some((c) => inCidr(ip, c)); };
/** GEOIP,private is a database category wider than LAN: carrier NAT, test networks, reserved ranges. */
const SPECIAL = ['0.0.0.0/8', '100.64.0.0/10', '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24', '192.52.193.0/24', '192.88.99.0/24', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '240.0.0.0/4', '64:ff9b::/96', '64:ff9b:1::/48', '100::/64', '2001::/23', '2001:db8::/32', '2620:4f:8000::/48', '3fff::/20', '5f00::/16'];
const special = (s: string) => { const ip = parseIp(s); return !!ip && SPECIAL.some((c) => inCidr(ip, c)); };
/** Default fake-ip pools of the core. */
export const isFakeIp = (s: string) => { const ip = parseIp(s); return !!ip && ['198.18.0.0/15', 'fdfe:dcba:9876::/48'].some((c) => inCidr(ip, c)); };

/**
 * Destination addresses of a name, A first. An empty answer is null, not "no address": /dns/query does not
 * look into `hosts:`, but real connections do.
 */
export async function lookup(ask: (type: 'A' | 'AAAA', code: number) => Promise<string[]>): Promise<string[] | null> {
  try { let ips = await ask('A', 1); if (!ips.length) ips = await ask('AAAA', 28); return ips.length ? ips : null; } catch { return null; }
}

/* ---------- user input ---------- */
export interface Target { host: string; ip: boolean; port: number; portGiven: boolean }
/** Domain, IP, host:port or URL, including Cyrillic domains. null = cannot be an address. */
export function parseTarget(input: string): Target | null {
  const raw = input.trim(); if (!raw || /\s/.test(raw)) return null;
  const bare = parseIp(raw);
  if (bare) return { host: raw.replace(/^\[|\]$/g, '').replace(/^::ffff:(?=\d+\.)/i, '').toLowerCase(), ip: true, port: 443, portGiven: false };
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw)?.[1]?.toLowerCase();
  try {
    // A web scheme makes URL apply host rules (punycode, lower case) whatever the original scheme was.
    const u = new URL(`https://${scheme ? raw.slice(scheme.length + 3) : raw.replace(/^\/\//, '')}`);
    const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase(); const isIp = !!parseIp(host);
    if (!host || (!isIp && !/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(host))) return null;
    if (isIp && !raw.includes('[') && !/\d+\.\d+\.\d+\.\d+/.test(raw)) return null; // URL reads "12345" as an address
    const explicit = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^/?#@]*@)?(?:\[[^\]]*\]|[^/?#:]*):(\d+)/i.exec(raw)?.[1];
    return { host, ip: isIp, port: explicit ? Number(explicit) : scheme === 'http' || scheme === 'ws' ? 80 : 443, portGiven: !!explicit };
  } catch { return null; }
}

/* ---------- rule evaluation ---------- */
export type Why = 'list' | 'geosite' | 'geoip' | 'asn' | 'sub' | 'device' | 'dns' | 'noresolve' | 'mixed' | 'inbound' | 'regex' | 'swap' | 'other';
export interface Tri { r: boolean | null; why?: Why }
export interface Ctx {
  /** '' when the target is an address */
  host: string;
  /** Destination addresses: the literal, or DNS answers in the family the core would use. null = not resolved. */
  ips: string[] | null;
  port: number; network: 'tcp' | 'udp';
  /** addresses of the chosen device; null = not chosen */
  src: string[] | null;
  sets: ReadonlyMap<string, RuleProvider>;
}
const YES: Tri = { r: true }; const NO: Tri = { r: false }; const dunno = (why: Why): Tri => ({ r: null, why }); const tri = (b: boolean) => (b ? YES : NO);
const norm = (t: string) => { const x = t.replace(/-/g, '').toLowerCase(); return x === 'ipcidr6' ? 'ipcidr' : x === 'subrule' ? 'subrules' : x; };

export function wildcard(p: string, s: string): boolean {
  let i = 0; let j = 0; let star = -1; let mark = 0;
  while (j < s.length) { if (p[i] === '*') { star = i++; mark = j; } else if (i < p.length && (p[i] === '?' || p[i] === s[j])) { i++; j++; } else if (star >= 0) { i = star + 1; j = ++mark; } else return false; }
  while (p[i] === '*') i++; return i === p.length;
}
function regex(p: string, s: string): Tri {
  const src = p.replace(/^\(\?i\)/, '');
  // .NET-only syntax that JavaScript would read differently instead of rejecting
  if (/\\[AZzGhQEpP]|\(\?[a-z]*[):]|\(\?>|\[\[:/.test(src.replace(/\(\?:/g, '('))) return dunno('regex');
  try { return tri(new RegExp(src, 'i').test(s)); } catch { return dunno('regex'); }
}
function ranges(p: string, n: number): boolean { return p === '*' || p.split(/[/,]/).some((x) => { const [a, b] = x.split('-').map((y) => Number(y.trim())); return b === undefined ? n === a : n >= a! && n <= b; }); }
/** Domain rule-set entry: "+.a.com" = itself and below, ".a.com" = below, "*" = one label. */
function domainEntry(e: string, host: string): boolean {
  const x = e.trim().toLowerCase(); if (!host) return false;
  const below = x.startsWith('+.') ? 0 : x.startsWith('.') ? 1 : -1;
  const a = x.replace(/^\+?\./, '').split('.'); const b = host.split('.'); const extra = b.length - a.length;
  return (below < 0 ? extra === 0 : extra >= below) && a.every((l, i) => l === '*' || l === b[i + extra]);
}
function overIps(c: Ctx, test: (ip: Ip) => boolean | null, noResolve = false): Tri {
  if (!c.ips) return dunno('dns');
  let hit = 0;
  for (const s of c.ips) { const ip = parseIp(s); const t = ip && test(ip); if (t === null) return dunno('other'); if (t) hit++; }
  if (!hit) return NO;
  if (!c.host) return YES;
  // The API hides no-resolve. With it, the rule sees the address only if an earlier rule already looked it up.
  return hit < c.ips.length ? dunno('mixed') : dunno(noResolve ? 'mixed' : 'noresolve');
}
function overSrc(c: Ctx, test: (ip: Ip) => boolean | null): Tri {
  if (!c.src?.length) return dunno('device');
  const t = c.src.map((s) => { const ip = parseIp(s); return ip ? test(ip) : null; });
  return t.includes(null) ? dunno('other') : t.every(Boolean) ? YES : t.some(Boolean) ? dunno('device') : NO;
}
/** Top-level "(…)" groups inside the outer parentheses. */
export function splitLogic(p: string): string[] | null {
  const s = p.trim(); const all: [number, number][] = []; const stack: number[] = [];
  for (let i = 0; i < s.length; i++) { if (s[i] === '(') stack.push(i); else if (s[i] === ')') { const a = stack.pop(); if (a === undefined) return null; all.push([a, i]); } }
  if (stack.length) return null;
  const out: [number, number][] = [];
  for (const [a, b] of all.sort((x, y) => x[0] - y[0])) if (!(a === 0 && b === s.length - 1) && !out.some(([c, d]) => a > c && b < d)) out.push([a, b]);
  return out.map(([a, b]) => s.slice(a + 1, b));
}
function evalText(text: string, c: Ctx, depth: number): Tri {
  // the core prints NOT as "(!(T,p))"
  const i = text.indexOf(','); if (i < 0) return dunno('other');
  let payload = text.slice(i + 1).trim(); const flag = /,\s*no-resolve\s*$/i.test(payload); if (flag) payload = payload.replace(/,\s*no-resolve\s*$/i, '');
  // A set entry may carry a field that the core ignores for these types: "DOMAIN-SUFFIX,a.b,Proxy".
  if (/^(domain(suffix|keyword|wildcard)?|network)$/.test(norm(text.slice(0, i).trim()))) payload = payload.replace(/,.*$/s, '');
  return evalRule(text.slice(0, i).trim(), payload, c, flag, depth + 1);
}
export function evalRule(type: string, payload: string, c: Ctx, noResolve = false, depth = 0): Tri {
  if (depth > 12) return dunno('other');
  const p = payload.trim(); const l = p.toLowerCase();
  switch (norm(type)) {
    case 'domain': return tri(!!c.host && c.host === l);
    case 'domainsuffix': return tri(!!c.host && (c.host === l || c.host.endsWith('.' + l)));
    case 'domainkeyword': return tri(!!c.host && c.host.includes(l));
    case 'domainwildcard': return tri(wildcard(l, c.host));
    case 'domainregex': return regex(p, c.host);
    case 'ipcidr': return overIps(c, (ip) => inCidr(ip, p), noResolve);
    case 'ipsuffix': return overIps(c, (ip) => inSuffix(ip, p), noResolve);
    case 'srcipcidr': return overSrc(c, (ip) => inCidr(ip, p));
    case 'srcipsuffix': return overSrc(c, (ip) => inSuffix(ip, p));
    case 'dstport': return tri(ranges(p, c.port));
    case 'network': return tri(l === c.network);
    case 'match': return YES;
    case 'geosite': return c.host ? dunno('geosite') : NO;
    case 'geoip':
      if (l === 'private' && c.ips?.some(special)) return dunno('geoip');
      if (l === 'lan' || l === 'private') return overIps(c, (ip) => LAN.some((x) => inCidr(ip, x)), noResolve);
      return c.ips?.length === 0 ? NO : dunno(c.ips ? 'geoip' : 'dns');
    case 'srcgeoip': return l === 'private' && c.src?.some(special) ? dunno('geoip') : l === 'lan' || l === 'private' ? overSrc(c, (ip) => LAN.some((x) => inCidr(ip, x))) : c.src?.length && c.src.every(isLan) ? NO : dunno('geoip');
    case 'ipasn': return c.ips?.length === 0 ? NO : dunno('asn');
    case 'srcipasn': return c.src?.length && c.src.every(isLan) ? NO : dunno('asn');
    case 'ruleset': return ruleSet(p, c, depth);
    case 'subrules': { const parts = splitLogic(`(${p})`); const t = parts?.length === 1 ? evalText(parts[0]!, c, depth) : dunno('sub'); return t.r === false ? NO : dunno('sub'); }
    case 'and': case 'or': case 'not': {
      const parts = splitLogic(p.replace(/^\(!/, '(')); if (!parts?.length) return dunno('other');
      const t = parts.map((x) => evalText(x, c, depth)); const u = t.find((x) => x.r === null);
      if (norm(type) === 'not') return u ?? tri(!t[0]!.r);
      const stop = norm(type) === 'or';
      return t.some((x) => x.r === stop) ? tri(stop) : u ?? tri(!stop);
    }
    case 'srcport': case 'inport': case 'inuser': case 'inname': case 'intype': case 'dscp': case 'uid': case 'rematchname': return dunno('inbound');
    default: return dunno(/^process/.test(norm(type)) ? 'inbound' : 'other');
  }
}
/** A private network smaller than /16: a list of the user's own devices rather than "the whole LAN". */
const ownDevices = (e: string) => { const i = e.indexOf('/'); return isLan(i < 0 ? e : e.slice(0, i)) && (i < 0 || Number(e.slice(i + 1)) > (e.includes(':') ? 64 : 16)); };
/**
 * RULE-SET,name,target,src compares the entries with the device instead of the site, and the API hides that flag.
 * The answer is certain only when both readings agree.
 */
function ruleSet(name: string, c: Ctx, depth: number): Tri {
  const t = matchSet(name, c, depth); const s = c.sets.get(name); const b = s?.behavior.toLowerCase();
  if (!s?.payload || b === 'domain' || t.r === null) return t;
  const own = (b === 'ipcidr' ? s.payload : s.payload.flatMap((e) => /^\s*IP-?CIDR6?\s*,\s*([^,\s]+)/i.exec(e)?.[1] ?? [])).filter(ownDevices);
  if (!own.length) return t;
  const swapped = overSrc(c, (ip) => own.some((e) => inCidr(ip, e) === true));
  return swapped.r === t.r ? t : dunno('swap');
}
function matchSet(name: string, c: Ctx, depth: number): Tri {
  const s = c.sets.get(name); const b = s?.behavior.toLowerCase();
  if (!s) return dunno('list');
  if (s.ruleCount === 0 || (b === 'domain' && !c.host) || (b === 'ipcidr' && c.ips?.length === 0)) return NO;
  if (!s.payload) return dunno('list');
  if (b === 'domain') return tri(s.payload.some((e) => domainEntry(e, c.host)));
  if (b === 'ipcidr') return overIps(c, (ip) => s.payload!.some((e) => inCidr(ip, e) === true));
  let unsure: Tri | undefined;
  for (const e of s.payload) { const t = evalText(e, c, depth); if (t.r) return YES; if (t.r === null) unsure ??= t; }
  return unsure ?? NO;
}

/* ---------- walk ---------- */
export interface Doubt { rule: RuleRow; why: Why }
export interface Verdict {
  /** exact = nothing above could catch it; probable = a few rules above might; unknown = too many might */
  certainty: 'exact' | 'probable' | 'unknown';
  /** null = no rule matched, the core sends such traffic directly */
  rule: RuleRow | null;
  target: string;
  /** rules above that could not be checked and lead elsewhere or to the same place */
  doubts: Doubt[];
  /** every doubt leads to the same target: the exit is certain even though the rule is not */
  sameTarget: boolean;
  /** matched but passed on by the core (PASS target, or UDP through a node without UDP) */
  passed: { rule: RuleRow; why: 'pass' | 'udp' }[];
  checked: number;
}
export function walk(rules: readonly RuleRow[], c: Ctx, map: Record<string, Proxy>): Verdict {
  const doubts: Doubt[] = []; const passed: Verdict['passed'] = []; const known = Object.keys(map).length > 0;
  let checked = 0; let hit: RuleRow | null = null; let rematch = false;
  for (const rule of rules) {
    if (rule.extra?.disabled) continue;
    checked++;
    const t = evalRule(rule.type, rule.payload, c); if (t.r === false) continue;
    if (norm(rule.type) !== 'subrules' && known) {
      const p = map[rule.proxy]; if (!p) continue; // the core skips rules with a missing target
      const leaf = map[resolveLeaf(map, rule.proxy)]?.type as string | undefined;
      const skip = leaf === 'Pass' ? 'pass' as const : c.network === 'udp' && p.udp === false ? 'udp' as const : null;
      if (skip) { if (t.r) passed.push({ rule, why: skip }); continue; }
      if (t.r && leaf === 'Rematch') rematch = true;
    }
    if (t.r === null) { doubts.push({ rule, why: t.why ?? 'other' }); continue; }
    hit = rule; break;
  }
  const target = hit?.proxy ?? 'DIRECT';
  const differ = doubts.filter((d) => d.rule.proxy !== target || norm(d.rule.type) === 'subrules');
  const catchAll = !hit || norm(hit.type) === 'match';
  // The core turns a placeholder address back into the name and applies the rules for that name.
  const certainty = rematch || (!c.host && c.ips?.some(isFakeIp)) ? 'unknown' : !doubts.length || !differ.length ? 'exact' : differ.length <= (catchAll ? 2 : 5) ? 'probable' : 'unknown';
  return { certainty, rule: hit, target, doubts, sameTarget: doubts.length > 0 && !differ.length, passed, checked };
}

/* ---------- ready-to-paste rule ---------- */
const cidr = (ip: string) => `${ip.replace(/%.*$/, '')}/${ip.includes(':') ? 128 : 32}`;
/** One line for the `rules:` list of the config. */
export function ruleLine(o: { host: string; ip: boolean; site?: string; devices?: string[]; target: string }): string {
  const what = o.ip ? `${o.host.includes(':') ? 'IP-CIDR6' : 'IP-CIDR'},${cidr(o.host)}` : o.site ? `DOMAIN-SUFFIX,${o.site}` : `DOMAIN,${o.host}`;
  const src = o.devices?.map((d) => `(SRC-IP-CIDR,${cidr(d)})`) ?? [];
  const body = src.length ? `AND,(${src.length > 1 ? `(OR,(${src.join(',')}))` : src[0]},(${what}${o.ip ? ',no-resolve' : ''})),${o.target}` : `${what},${o.target}${o.ip ? ',no-resolve' : ''}`;
  return `- ${/: |:$| #|^\s|\s$/.test(body) ? `'${body.replaceAll("'", "''")}'` : body}`;
}

/* ---------- DNS questions ---------- */
/** Address -> the name PTR records live under. */
export function reverseName(ip: string): string | null {
  const p = parseIp(ip); if (!p) return null;
  return p.v === 4 ? [0, 8, 16, 24].map((s) => (p.n >> BigInt(s)) & 255n).join('.') + '.in-addr.arpa' : [...p.n.toString(16).padStart(32, '0')].reverse().join('.') + '.ip6.arpa';
}
/** What to ask for: links and addresses are accepted as well as names. */
export function queryName(input: string, type: string): string | null {
  const s = input.trim().replace(/\.$/, ''); if (type === 'PTR' && parseIp(s)) return reverseName(s);
  const t = parseTarget(s); return t && !t.ip ? t.host : null;
}
