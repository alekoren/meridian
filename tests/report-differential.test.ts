import { expect, it } from 'vitest';
import * as now from '@/features/dns/report';
import type { ReportInput, ReportWords } from '@/features/dns/report';
import * as before from './report-1.0.1';

/** Random names, addresses and core lines: nothing that 1.0.1 hid may become readable. ROUNDS and SEED widen the search by hand. */
const ROUNDS = Number(process.env.ROUNDS ?? 1500); let seed = Number(process.env.SEED ?? 11);
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
const pick = <T,>(a: readonly T[]): T => a[rnd(a.length)]!; const some = <T,>(n: number, f: () => T) => Array.from({ length: n }, f);
const w = { node: 'n', address: 'a', site: 's', link: 'l', hidden: 'h', device: 'd', subscription: 'u' };
const t: ReportWords = { title: '', core: '', mode: '', made: '', rules: () => '', groups: 'G', subs: 'S', sets: 'R', failures: () => 'F', errors: 'E', nodes: String, entries: String, none: '-', noAnswer: '', ms: '', updated: () => '', ruleWord: 'rule' };
const WORDS = ['Zephyr', 'quartz', 'Lisbon', 'harbour', 'SOLVEIG', 'Кварц', 'brisk', 'Tundra', '🇳🇱 Vjk', 'key', 'Zeph', 'xq7'];
const SEPS = [' ', '-', '_', '.', ' | ', ' (', ')', '/', ':', ' 0', '', '+', ', ', '@', '=', '"', '[', ']', '%', '\\', '://', ' key=', ' --> ', ': '];
const word = () => { const x = pick(WORDS); return rnd(6) ? x : rnd(2) ? x.toLowerCase() : x.toUpperCase(); };
const name = () => { let s = word(); for (let i = rnd(4); i--;) s += pick(SEPS) + word(); return s; };
const address = () => pick([() => `${100 + rnd(99)}.77.${100 + rnd(99)}.88`, () => `2001:db8:${(4096 + rnd(9999)).toString(16)}::7`, () => `${word()}.example`, () => `gw.${word()}-${word()}.example.org`, () => `https://${word()}.example/${word()}?token=${word()}`, () => `${word()}@${word()}.example`, () => '6ba7b810-9dad-11d1-80b4-00c04fd430c8', () => `Vjk${'q9'.repeat(14)}`])();
const LINES: ((x: string, y: string) => string)[] = [
  (x, y) => `12:00:01 ${x} failed to get the second response from ${y}: EOF`, (x) => `initial proxy provider ${x} error: EOF`, (x, y) => `${x}:443 connect error: ${y} refused`, (x, y) => `dial tcp: lookup ${x} on ${y}:53: no such host`, (x) => `lookup ${x}`,
  (x, y) => `[TCP] dial ${y} (match DomainKeyword/${x}) 192.168.1.2:5 --> ${x}:443 error: x`, (x, y) => `[UDP] dial G (match InUser/${x}) ${y}:5(${x}, uid=9) --> h.example:443 error: dial udp4 ${x}:1`, (x, y) => `open /home/${x}/providers/${y}.yaml: denied`, (x, y) => `rules[3] [DOMAIN-SUFFIX,${x},${y}] error: x`,
  (x, y) => `rules[4] [AND,((DOMAIN-REGEX,${x}),(NETWORK,tcp)),${y}] error`, (x, y) => `pull ${x}.example.com, ${y}`, (x, y) => `Get "https://${x}.example/${y}": EOF`, (x, y) => `"${x}" not found in [${y}]`, (x, y) => `file ${x}.yaml_old ${y}_x`, (x, y) => `via @${x}.example=${y}; password: ${x}`,
  (x, y) => `${x}${y}`, (x, y) => `${encodeURIComponent(x)}/${encodeURIComponent(y)}`, (x, y) => `line:vless://${x}#${y}`, (x, y) => `error:${y} line:vless://${x}`, (x, y) => `token ${x} secret="${y}" uuid=${x}`, (x, y) => `${y}.${x}.`, (x) => `C:\\Users\\${x}\\a`,
];
it('hides everything that 1.0.1 hid', () => {
  const parts = [...new Set([...WORDS.flatMap((x) => [x, x.toLowerCase(), x.toUpperCase()]), '6ba7b810', '00c04fd430c8', 'q9q9'].flatMap((x) => { const c = [...x]; return c.slice(2).map((_, i) => c.slice(i, i + 3).join('')); }))]; const bad: string[] = [];
  for (let k = 0; k < ROUNDS; k++) {
    const nodes = some(3, name); const subs = some(2, name); const secrets = some(2, name); const own = [...nodes, ...subs, ...secrets];
    const any = () => (rnd(4) ? pick(own) : rnd(3) ? address() : `${pick(own)}${pick(SEPS)}${rnd(2) ? pick(own) : word()}`); const line = () => pick(LINES)(any(), any()); const rule = () => `${pick(['DomainSuffix', 'DomainKeyword', 'RuleSet', 'InUser', 'DomainRegex', 'Match', 'AND'])} ${any()}`;
    const host = () => { const x = any(); return { host: x, ip: /^[\d.]+$|^2001:/.test(x) }; };
    const i: ReportInput = {
      core: 'v', panel: '1', mode: 'r', at: '', since: '', rules: 0, disabledRules: 0, groups: [{ name: any(), type: 'X', path: [any()], ms: 1 }], sets: [{ name: any(), count: 1, updated: '' }], subscriptions: subs.map((x) => ({ name: x, nodes: 1, updated: '', error: rnd(2) ? line() : undefined })),
      failures: some(2, () => ({ ...host(), count: 1, cause: 'c', group: any(), rule: rule(), devices: [pick(['mihomo', '192.168.1.7'])], raw: '' })), errors: some(2, line), showSites: !rnd(2),
    };
    // One row at a time, so that a gain in one place cannot cover a loss in another.
    const run = (m: { buildReport: typeof now.buildReport; Redactor: unknown }) => m.buildReport(i, t, new (m.Redactor as typeof now.Redactor)(w, { nodes, secrets })).split('\n');
    const a = run(before as unknown as typeof now); const b = run(now); const count = (s: string, x: string) => s.split(x).length - 1; const ip = (s: string) => (s.match(/\.77\.|2001:db8/g) ?? []).length;
    b.forEach((s, j) => { const old = a[j] ?? ''; if (a.length !== b.length || ip(s) > ip(old) || parts.some((x) => count(s, x) > count(old, x))) bad.push(JSON.stringify({ nodes, subs, secrets, old, new: s })); });
  }
  expect(bad.length, bad.slice(0, 6).join('\n')).toBe(0);
}, 600_000);
