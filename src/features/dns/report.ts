/** Text for asking for help in a chat. Everything that identifies the user, the provider or a server is replaced. */
const DOMAIN = /(?<![\p{L}\p{N}_@-])(?:[\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?\.)+[\p{L}][\p{L}\p{N}-]+\.?(?![\p{L}\p{N}_])/gu;
const V4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?(?!\d|\.\d)/g;
const V6 = /(?<![\w:.])(?:[0-9a-f]{0,4}:){2,7}(?:(?:\d{1,3}\.){3}\d{1,3}|[0-9a-f]{0,4})(?:%[\w.-]+)?(?:\/\d{1,3})?(?![\w:])/gi;
/** Rules that name a site or a person, in the API and config spelling: "DomainKeyword(x)", "(match DomainKeyword/x)", "DOMAIN-KEYWORD,x". */
const RULE = /(?<![\p{L}\p{N}-])(?:(Domain(?:Suffix|Keyword|Regex|Wildcard)?|DOMAIN(?:-(?:SUFFIX|KEYWORD|REGEX|WILDCARD))?)|InUser|IN-USER|ProcessPath(?:Regex|Wildcard)?|PROCESS-PATH(?:-(?:REGEX|WILDCARD))?)[,(/]/gu;
/** Where the payload that starts at `i` ends: a comma or bracket that is not its own. */
function payloadEnd(s: string, i: number, regex: boolean): number {
  for (let depth = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '\\') i++; else if (c === '(') depth++; else if (c === ')') { if (!depth--) return i; } else if (!regex && (c === ',' || c === ']')) return i;
  }
  return s.length;
}
export interface Words { node: string; address: string; site: string; link: string; hidden: string; device: string; subscription: string }
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class Redactor {
  private alias = new Map<string, string>(); private counts = new Map<string, number>();
  private names: RegExp | null = null; private nodes = new Set<string>(); private secrets: string[];
  constructor(private w: Words, o: { nodes: Iterable<string>; secrets?: (string | undefined)[] }) {
    this.secrets = [...new Set((o.secrets ?? []).filter((s): s is string => !!s?.trim()))].flatMap((s) => [s, encodeURIComponent(s)]).sort((a, b) => b.length - a.length);
    for (const n of o.nodes) if (n.trim()) this.nodes.add(n);
    // Longest first: "DE 10" must not become "<DE 1>0".
    const list = [...this.nodes].sort((a, b) => b.length - a.length);
    if (list.length) this.names = new RegExp(list.map((n) => `${/^[\p{L}\p{N}]/u.test(n) ? '(?<![\\p{L}\\p{N}])' : ''}${esc(n)}${/[\p{L}\p{N}]$/u.test(n) ? '(?![\\p{L}\\p{N}])' : ''}`).join('|'), 'gu');
  }
  get siteWord() { return this.w.site; }
  private as(kind: string, value: string) {
    const k = `${kind}\0${value.toLowerCase()}`; let a = this.alias.get(k);
    if (!a) { const n = (this.counts.get(kind) ?? 0) + 1; this.counts.set(kind, n); this.alias.set(k, (a = `[${kind} ${n}]`)); }
    return a;
  }
  /** The same value always gets the same number, so a reader can still follow the story. */
  node = (s: string) => this.as(this.w.node, s);
  device = (s: string) => this.as(this.w.device, s);
  subscription = (s: string) => this.as(this.w.subscription, s);
  site = (s: string) => this.as(this.w.site, s);
  private rulePayloads(s: string): string {
    let out = ''; let from = 0; RULE.lastIndex = 0;
    for (let m = RULE.exec(s); m; m = RULE.exec(s)) {
      const start = m.index + m[0].length; const end = payloadEnd(s, start, /regex/i.test(m[0])); const value = s.slice(start, end);
      if (value) out += s.slice(from, start) + (m[1] ? this.site(value) : `[${this.w.hidden}]`); else out += s.slice(from, end);
      from = RULE.lastIndex = end;
    }
    return out + s.slice(from);
  }
  /** "Type payload" as shown in the list of failed sites. */
  rule(s: string): string { return this.text(s.replace(/^([A-Za-z-]+) (?=[^\s])/, '$1,')).replace(/^([A-Za-z-]+),/, '$1 '); }
  text(input: string): string {
    let s = input;
    for (const x of this.secrets) s = s.replaceAll(x, `[${this.w.hidden}]`);
    s = this.rulePayloads(s);
    if (this.names) s = s.replace(this.names, (x) => this.node(x));
    return s
      .replace(/"[a-z][a-z0-9+.-]*:\/\/[^"\n]*"/gi, `"[${this.w.link}]"`)
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/(?:\[[^\]\n]*\]|[^\s"'<>\]])+/gi, `[${this.w.link}]`)
      .replace(/\b(lookup )([\w-]+)(?=:? |:?$)/g, (_, a: string, x: string) => a + this.site(x))
      .replace(/((?:--> |\bdial (?:tcp|udp)[46]? ))([\w-]*[A-Za-z][\w-]*)(?=:\d)/g, (_, a: string, x: string) => a + this.site(x))
      .replace(/\b(authorization|bearer|token|secret|password|passwd|pwd|uuid|key|psk|auth)(["']?\s*[:=]\s*["']?|\s+)(?:bearer\s+)?(?!\[)[^\s"',;]+/gi, (all, k: string, sep: string) => (/[:=]/.test(sep) || /^bearer$/i.test(k) ? `${k}${sep}[${this.w.hidden}]` : all))
      .replace(/[\w.+-]+@[\w.-]+/g, `[${this.w.hidden}]`)
      .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, `[${this.w.hidden}]`)
      .replace(V6, (x) => (/^\d{1,2}:\d{2}:\d{2}$/.test(x) || !/[0-9a-f]/i.test(x) ? x : this.as(this.w.address, x)))
      .replace(V4, (x) => this.as(this.w.address, x))
      .replace(DOMAIN, (x) => this.as(this.w.site, x.replace(/\.$/, '')))
      .replace(/(?<![\p{L}\p{N}[])(?=[A-Za-z0-9_+/=-]*\d)(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/-]{24,}={0,2}/gu, `[${this.w.hidden}]`);
  }
}

/* ---------- the report itself ---------- */
export interface ReportInput {
  core: string; panel: string; mode: string; at: string; since: string;
  groups: { name: string; type: string; path: string[]; ms: number | undefined }[];
  subscriptions: { name: string; nodes: number; updated: string; error?: string }[];
  sets: { name: string; count: number; updated: string; error?: string }[];
  disabledRules: number; rules: number;
  failures: { host: string; ip: boolean; count: number; cause: string; group: string; rule: string; devices: string[]; raw: string }[];
  errors: string[]; showSites: boolean;
}
export interface ReportWords { title: string; core: string; mode: string; made: string; rules: (n: number, off: number) => string; groups: string; subs: string; sets: string; failures: (since: string) => string; errors: string; nodes: (n: number) => string; entries: (n: number) => string; none: string; noAnswer: string; ms: string; updated: (s: string) => string; ruleWord: string }
export function buildReport(i: ReportInput, w: ReportWords, r: Redactor): string {
  const groupNames = new Set(i.groups.map((g) => g.name)); const subs = i.subscriptions.map((s) => s.name).filter((n) => n.trim().length > 2).sort((a, b) => b.length - a.length);
  // Groups are often named after the subscription.
  const label = (s: string) => { for (const n of subs) s = s.replaceAll(n, r.subscription(n)); return s; };
  const group = (n: string) => r.text(label(n));
  const step = (n: string) => (groupNames.has(n) || /^(DIRECT|REJECT(-DROP)?|PASS|PASS-RULE|COMPATIBLE|GLOBAL)$/.test(n) ? group(n) : r.node(n));
  const err = (e?: string) => (e ? `, ${r.text(label(e))}` : '');
  const site = (f: ReportInput['failures'][number]) => (f.ip ? r.text(f.host) : i.showSites && r.text(f.host).startsWith('[' + r.siteWord) ? f.host : r.site(f.host));
  const out = [w.title, `${w.made}: ${i.at}`, `Meridian ${i.panel}, ${w.core} ${r.text(i.core)}`, `${w.mode}: ${i.mode}`, w.rules(i.rules, i.disabledRules)];
  const part = (h: string, rows: string[]) => out.push('', h, ...(rows.length ? rows.map((x) => `- ${x}`) : [`- ${w.none}`]));
  part(w.groups, i.groups.map((g) => `${group(g.name)} (${g.type}): ${g.path.map(step).join(' → ') || w.none}${g.ms === undefined ? '' : g.ms > 0 ? `, ${g.ms} ${w.ms}` : `, ${w.noAnswer}`}`));
  if (i.subscriptions.length) part(w.subs, i.subscriptions.map((s) => `${r.subscription(s.name)}: ${w.nodes(s.nodes)}, ${w.updated(s.updated)}${err(s.error)}`));
  if (i.sets.length) part(w.sets, i.sets.map((s) => `${r.text(label(s.name))}: ${w.entries(s.count)}, ${w.updated(s.updated)}${err(s.error)}`));
  part(w.failures(i.since), i.failures.map((f) => `${site(f)} ×${f.count}: ${f.cause}; ${step(f.group)}${f.rule ? `; ${w.ruleWord} ${r.rule(label(f.rule))}` : ''}; ${f.devices.map(r.device).join(', ')}`));
  part(w.errors, i.errors.map((e) => r.text(label(e))));
  return out.join('\n');
}
