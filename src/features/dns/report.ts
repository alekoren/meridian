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

/** A piece of the text to hide and the word that stands for it. */
interface Span { from: number; to: number; word: string }
type Find = (s: string) => Span[];
/** What the first group of `re` matched stays readable. */
const find = (re: RegExp, word: string, skip?: (x: string) => boolean): Find => (s) => [...s.matchAll(re)].flatMap((m) => { const x = m[1] ?? ''; return m[0].length === x.length || skip?.(m[0]) ? [] : [{ from: m.index + x.length, to: m.index + m[0].length, word }]; });
const names = (list: Iterable<string>, word: string, whole = false): Find => {
  const known = [...new Set(list)].map((n) => ({ n, left: whole && /^[\p{L}\p{N}]/u.test(n), right: whole && /[\p{L}\p{N}]$/u.test(n) }));
  return (s) => {
    const out: Span[] = [];
    for (const { n, left, right } of known) for (let from = s.indexOf(n); from >= 0; from = s.indexOf(n, from + 1)) {
      const to = from + n.length;
      if (!(left && /[\p{L}\p{N}]$/u.test(s.slice(Math.max(0, from - 2), from))) && !(right && /^[\p{L}\p{N}]/u.test(s.slice(to, to + 2)))) out.push({ from, to, word });
    }
    return out;
  };
};

/**
 * Every kind of private text is looked for in the original line, and overlapping finds are hidden as one piece: no
 * replacement can cut a longer name and leave its rest behind. The same search also runs step by step, each step seeing
 * the labels of the ones before, because some finds appear only next to a label. Whatever either search finds is hidden.
 */
export class Redactor {
  private alias = new Map<string, string>(); private counts = new Map<string, number>(); private subs: Find[] = []; private steps: Find[];
  constructor(private w: Words, o: { nodes: Iterable<string>; secrets?: (string | undefined)[] }) {
    const secrets = [...new Set((o.secrets ?? []).filter((s): s is string => !!s?.trim()))].flatMap((s) => [s, encodeURIComponent(s)]).sort((a, b) => b.length - a.length);
    this.steps = [
      ...secrets.map((s) => names([s], w.hidden)), this.payloads, names([...o.nodes].filter((n) => n.trim()), w.node, true),
      find(/(?<=")[a-z][a-z0-9+.-]*:\/\/[^"\n]*(?=")/gi, w.link), find(/\b[a-z][a-z0-9+.-]*:\/\/(?:\[[^\]\n]*\]|[^\s"'<>\]])+/gi, w.link),
      find(/\b(lookup )[\w-]+(?=:? |:?$)/g, w.site), find(/((?:--> |\bdial (?:tcp|udp)[46]? ))[\w-]*[A-Za-z][\w-]*(?=:\d)/g, w.site),
      find(/\b((?:authorization|bearer|token|secret|password|passwd|pwd|uuid|key|psk|auth)["']?\s*[:=]\s*["']?|bearer\s+)(?:bearer\s+)?(?!\[)[^\s"',;]+/gi, w.hidden),
      find(/[\w.+-]+@[\w.-]+/g, w.hidden), find(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, w.hidden),
      find(V6, w.address, (x) => /^\d{1,2}:\d{2}:\d{2}$/.test(x) || !/[0-9a-f]/i.test(x)), find(V4, w.address), find(DOMAIN, w.site),
      find(/(?<![\p{L}\p{N}[])(?=[A-Za-z0-9_+/=-]*\d)(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/-]{24,}={0,2}/gu, w.hidden),
      find(/((?:\/home\/|\/Users\/|\\Users\\))[^/\\\s:]+/g, w.hidden),
      // Names the core still remembers but the lists no longer have.
      find(/^((?:[\d:.]+ )?).+(?= failed to get the second response)/g, w.node), find(/\b(proxy provider ).+?(?= error\b)/g, w.subscription),
    ];
  }
  /** Groups are often named after the subscription. */
  subscriptions(list: string[]) { this.subs = [...list].sort((a, b) => b.length - a.length).map((n) => names([n], this.w.subscription)); }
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
  private payloads: Find = (s) => {
    const out: Span[] = []; RULE.lastIndex = 0;
    for (let m = RULE.exec(s); m; m = RULE.exec(s)) {
      const from = m.index + m[0].length; const to = payloadEnd(s, from, /regex/i.test(m[0]));
      if (to > from) out.push({ from, to, word: m[1] ? this.w.site : this.w.hidden });
      RULE.lastIndex = to;
    }
    return out;
  };
  private spans(raw: string): Span[] {
    const all: Span[] = []; let s = raw; let at = Array.from({ length: raw.length }, (_, i): readonly [number, number] => [i, i + 1]);
    for (const step of [...this.subs, ...this.steps]) {
      all.push(...step(raw));
      const hits = step(s).sort((a, b) => a.from - b.from || b.to - a.to); if (!hits.length) continue;
      let next = ''; const to: (readonly [number, number])[] = []; let done = 0;
      for (const h of hits) {
        if (h.from < done) continue;
        const span = { from: at[h.from]![0], to: at[h.to - 1]![1], word: h.word }; all.push(span);
        const label = h.word === this.w.link || h.word === this.w.hidden ? `[${h.word}]` : `[${h.word} 1]`;
        next += s.slice(done, h.from) + label; for (let i = done; i < h.from; i++) to.push(at[i]!); for (let i = 0; i < label.length; i++) to.push([span.from, span.to]);
        done = h.to;
      }
      for (let i = done; i < s.length; i++) to.push(at[i]!);
      s = next + s.slice(done); at = to;
    }
    return all.sort((a, b) => a.from - b.from);
  }
  private hide(s: string, spans: Span[]): string {
    let out = ''; let done = 0;
    for (let i = 0; i < spans.length;) {
      const { from } = spans[i]!; let { to, word } = spans[i]!; let best = to - from;
      for (i++; i < spans.length && spans[i]!.from < to; i++) { const x = spans[i]!; if (x.to - x.from > best) { best = x.to - x.from; word = x.word; } to = Math.max(to, x.to); }
      const value = s.slice(from, to);
      out += s.slice(done, from) + (word === this.w.link || word === this.w.hidden ? `[${word}]` : this.as(word, word === this.w.site ? value.replace(/\.$/, '') : value)); done = to;
    }
    return out + s.slice(done);
  }
  /** A site address and nothing else: no known name, address or key is a part of it. */
  isSite(s: string): boolean { const x = this.spans(s); return x.some((y) => y.from === 0 && y.to === s.length) && x.every((y) => y.word === this.w.site); }
  /** "Type payload" as shown in the list of failed sites. */
  rule(s: string): string { return this.hide(s, [...this.spans(s), ...this.spans(s.replace(/^([A-Za-z-]+) (?=[^\s])/, '$1,'))].sort((a, b) => a.from - b.from)); }
  text(input: string): string {
    // The core quotes a subscription line it cannot read, whatever its length and content.
    const s = input.replace(/(\bline:)\s*[a-z][a-z0-9+.-]*:\/\/.*/gi, `$1[${this.w.link}]`);
    return this.hide(s, this.spans(s));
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
  const groupNames = new Set(i.groups.map((g) => g.name)); const subs = i.subscriptions.map((s) => s.name).filter((n) => n.trim().length > 2);
  r.subscriptions(subs);
  const step = (n: string) => (groupNames.has(n) || /^(DIRECT|REJECT(-DROP)?|PASS|PASS-RULE|COMPATIBLE|GLOBAL)$/.test(n) ? r.text(n) : r.node(n));
  const err = (e?: string) => (e ? `, ${r.text(e)}` : '');
  // `mihomo` is the core itself: it downloads subscriptions, and nobody opened that address.
  const site = (f: ReportInput['failures'][number]) => (f.ip ? r.text(f.host) : i.showSites && !f.devices.includes('mihomo') && r.isSite(f.host) ? f.host : r.site(f.host));
  const out = [w.title, `${w.made}: ${i.at}`, `Meridian ${i.panel}, ${w.core} ${r.text(i.core)}`, `${w.mode}: ${i.mode}`, w.rules(i.rules, i.disabledRules)];
  const part = (h: string, rows: string[]) => out.push('', h, ...(rows.length ? rows.map((x) => `- ${x}`) : [`- ${w.none}`]));
  part(w.groups, i.groups.map((g) => `${r.text(g.name)} (${g.type}): ${g.path.map(step).join(' → ') || w.none}${g.ms === undefined ? '' : g.ms > 0 ? `, ${g.ms} ${w.ms}` : `, ${w.noAnswer}`}`));
  if (i.subscriptions.length) part(w.subs, i.subscriptions.map((s) => `${r.subscription(s.name)}: ${w.nodes(s.nodes)}, ${w.updated(s.updated)}${err(s.error)}`));
  if (i.sets.length) part(w.sets, i.sets.map((s) => `${r.text(s.name)}: ${w.entries(s.count)}, ${w.updated(s.updated)}${err(s.error)}`));
  part(w.failures(i.since), i.failures.map((f) => `${site(f)} ×${f.count}: ${f.cause}; ${step(f.group)}${f.rule ? `; ${w.ruleWord} ${r.rule(f.rule)}` : ''}; ${f.devices.map(r.device).join(', ')}`));
  part(w.errors, i.errors.map((e) => r.text(e)));
  return out.join('\n');
}
