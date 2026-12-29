/** Pure parsing of core log lines. Shapes: mihomo tunnel/tunnel.go, logMetadata and logMetadataErr. */
export interface Flow { net: 'TCP' | 'UDP'; src: string; host: string; port: string; rule: string; payload: string; /** outermost group, or the node itself */ group: string; node: string; error?: string }
export type Cause = 'node' | 'timeout' | 'refused' | 'reset' | 'dns' | 'unreachable' | 'tls' | 'auth' | 'reject' | 'other';

export function splitAddr(s: string): [host: string, port: string] {
  const v6 = /^\[(.+)\]:(\d+)$/.exec(s); if (v6) return [v6[1]!, v6[2]!];
  const i = s.lastIndexOf(':'); return i > 0 && s.indexOf(':') === i && /^\d+$/.test(s.slice(i + 1)) ? [s.slice(0, i), s.slice(i + 1)] : [s, ''];
}
const srcIp = (s: string) => splitAddr(s.replace(/\(.*\)$/, ''))[0].replace(/^::ffff:(?=\d+\.)/i, '');
/** '' = the router: the core itself and programs on it have no address of their own. */
export const deviceIp = (src: string) => (/^127\.|^::1$|^mihomo$/.test(src) ? '' : src);
const balanced = (s: string) => { let n = 0; for (const c of s) { if (c === '[') n++; else if (c === ']' && --n < 0) return false; } return !n; };
/** "Group[Node]". Both names may have brackets of their own: "[EU] Video[Node [x1]]". */
function via(s: string): [string, string] {
  const first = s.indexOf('[', 1); if (first < 0 || !s.endsWith(']')) return [s, s];
  for (let i = first; i > 0; i = s.indexOf('[', i + 1)) if (balanced(s.slice(0, i)) && balanced(s.slice(i + 1, -1))) return [s.slice(0, i), s.slice(i + 1, -1)];
  return s[0] === '[' ? [s, s] : [s.slice(0, first), s.slice(first + 1, -1)];
}
/** "127.0.0.1:5(curl, uid=1000)": programs on the router are logged with their name. */
const SRC = /[^\s(]+(?:\((?:[^()]|\([^()]*\))*\))?/.source;
const DIAL = new RegExp(`^\\[(TCP|UDP)\\] dial (.+?)(?: \\(match ([A-Za-z]+)\\/(.*?)\\))? (${SRC}) --> (\\S+) error: (.*)$`, 's');
const FLOW = /^\[(TCP|UDP)\] (\S+(?: [^)]*\))?) --> (\S+) (?:match ([A-Za-z]+)(?:\((.*)\))? |doesn't match any rule )?using (.+)$/s;
export function parseFlow(text: string): Flow | null {
  if (text[0] !== '[') return null;
  let m = DIAL.exec(text);
  if (m) { const [host, port] = splitAddr(m[6]!); return { net: m[1] as Flow['net'], src: srcIp(m[5]!), host, port, rule: m[3] ?? '', payload: m[4] ?? '', group: m[2]!, node: '', error: m[7]! }; }
  m = FLOW.exec(text);
  if (m) { const [host, port] = splitAddr(m[3]!); const [group, node] = via(m[6]!); return { net: m[1] as Flow['net'], src: srcIp(m[2]!), host, port, rule: m[4] ?? '', payload: m[5] ?? '', group, node }; }
  return null;
}
export const isReject = (f: Flow) => !f.error && /^REJECT(-DROP)?$/.test(f.node);
export function causeOf(error: string, dst = ''): Cause {
  const full = error.toLowerCase(); const e = full.replace(/(?<![\p{L}\p{N}_-])[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/gu, ''); // "nl-tls.a.b" is a name, not a cause
  if (/x509|certificate|tls|handshake/.test(e)) return 'tls';
  if (/authenti|unauthori|invalid (user|password)|wrong password/.test(e)) return 'auth';
  // Outbounds wrap their own dial failures as "<server> connect error: ...": the node, not the site, is silent.
  const dialled = /^(\S+):\d+ /.exec(full)?.[1];
  if (/connect error|all proxies/.test(e) || (dialled && dialled.replace(/[[\]]/g, '') !== dst.toLowerCase())) return 'node';
  if (/no such host|resolve|dns|couldn't find ip/.test(e)) return 'dns';
  if (/refused/.test(e)) return 'refused';
  if (/unreachable|no route/.test(e)) return 'unreachable';
  if (/reset|broken pipe|\beof\b|closed/.test(e)) return 'reset';
  if (/timeout|timed out|deadline/.test(e)) return 'timeout';
  return 'other';
}
/** Repeats differ only by the random source port. */
export const repeatKey = (text: string) => text.replace(/(\s|^)(\[[0-9a-f:.]+\]|[\d.]+):\d+(?=(\([^)]*\))? -->)/i, '$1$2');

export interface Failure { key: string; host: string; blocked: boolean; cause: Cause; count: number; first: number; last: number; /** ip -> count */ devices: Record<string, number>; net: Flow['net']; port: string; rule: string; payload: string; group: string; raw: string; /** connection -> its last attempt, recent ones only */ tries: Map<string, number> }
const PER_KIND = 300; const RETRY_MS = 10_000;
/** Source with port and target: the core retries one connection up to ten times and logs each attempt. */
const CONN = new RegExp(`${SRC} --> \\S+`);
const connOf = (text: string) => CONN.exec(text)?.[0] ?? '';
const MAX_TRIES = 200;
/** Mutates `map`; returns whether anything changed. The least recent host is dropped above the cap. */
export function addFailure(map: Map<string, Failure>, text: string, at: number): boolean {
  const f = parseFlow(text); if (!f?.host) return false;
  const blocked = isReject(f); if (!f.error && !blocked) return false;
  const key = `${blocked ? 'b' : 'e'}|${f.host}`; const old = map.get(key);
  // A device opens several connections at once, and their attempts are mixed in the log.
  const tries = old?.tries ?? new Map<string, number>(); const conn = connOf(text); const retry = !!f.error && at - (tries.get(conn) ?? -Infinity) < RETRY_MS;
  if (f.error) { tries.delete(conn); tries.set(conn, at); for (const [k, v] of tries) if (tries.size > MAX_TRIES || at - v >= RETRY_MS) tries.delete(k); else break; }
  const devices = { ...old?.devices }; if (f.src && !retry) devices[f.src] = (devices[f.src] ?? 0) + 1;
  map.delete(key); // re-insert: Map order is recency
  map.set(key, { key, host: f.host, blocked, cause: blocked ? 'reject' : causeOf(f.error!, f.host), count: (old?.count ?? 0) + (retry ? 0 : 1), first: old?.first ?? at, last: at, devices, net: f.net, port: f.port, rule: f.rule, payload: f.payload, group: f.group, raw: text, tries });
  if (!old) { let n = 0; for (const v of map.values()) if (v.blocked === blocked) n++; if (n > PER_KIND) for (const [k, v] of map) if (v.blocked === blocked) { map.delete(k); break; } }
  return true;
}
