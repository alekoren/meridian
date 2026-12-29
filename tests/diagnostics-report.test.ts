import { describe, expect, it } from 'vitest';
import { buildReport, Redactor, type ReportInput, type ReportWords } from '@/features/dns/report';
const words = { node: 'узел', address: 'адрес', site: 'сайт', link: 'ссылка скрыта', hidden: 'скрыто', device: 'устройство', subscription: 'подписка' };
const make = (nodes: string[] = [], secrets: string[] = []) => new Redactor(words, { nodes, secrets });
describe('report redaction', () => {
  it('removes the secret, also URL-encoded', () => { const t = make([], ['p@ss w0rd']).text('a p@ss w0rd b token=p%40ss%20w0rd'); expect(t).not.toMatch(/w0rd|p@ss|p%40/); });
  it('removes IPv4, IPv6, CIDR and mapped addresses but keeps clock times and versions', () => {
    const t = make().text('14:05:33 v1.19.36 192.168.1.20:51544 --> [2001:db8::7]:443 fe80::1%br0 ::ffff:10.1.2.3 10.0.0.0/8');
    expect(t).toContain('14:05:33'); expect(t).toContain('v1.19.36'); expect(t).not.toMatch(/192\.168|2001|fe80|10\.\d|br0/);
  });
  it('gives one value one number', () => { const t = make().text('1.1.1.1 2.2.2.2 1.1.1.1'); expect(t).toBe('[адрес 1] [адрес 2] [адрес 1]'); });
  it('removes hostnames, links and subscription tokens', () => {
    const t = make().text('nl-01.vpn-provider.example:443 connect error; https://sub.vpn.example/api/v1/client?token=abcdef vless://uuid@host.example:443#x пример.рф');
    expect(t).not.toMatch(/vpn|provider|abcdef|uuid|vless|пример/); expect(t).toContain('connect error');
  });
  it('removes node names, longest first and on word borders', () => {
    const r = make(['DE', 'DE 10', '🇳🇱 Amsterdam (premium)', 'a.b+c']); const t = r.text('Auto[DE 10] DE DECIDE 🇳🇱 Amsterdam (premium) a.b+c');
    expect(t).toBe('Auto[[узел 1]] [узел 2] DECIDE [узел 3] [узел 4]');
  });
  it('removes credentials, uuids, mails and long keys', () => {
    const t = make().text('password: hunter2 Authorization: Bearer abc.def uuid=1 6ba7b810-9dad-11d1-80b4-00c04fd430c8 me@mail.example AAAAB3NzaC1yc2EAAAADAQABAAABgQC7');
    expect(t).not.toMatch(/hunter2|abc\.def|6ba7b810|me@|AAAAB3/);
  });
  it('removes sites and people from rule text in every spelling', () => {
    for (const x of ['DomainKeyword mybank', 'DomainRegex ^(.*\\.)?mybank\\.com$', 'DomainWildcard *.mybank.*', 'AND ((Network,tcp) && (DomainKeyword,mybank))', 'NOT (!(DomainRegex,^(a|mybank)$))', 'InUser mybank', 'ProcessPath /home/mybank/app']) expect(make().rule(x)).not.toContain('mybank');
    const t = make().text('[TCP] dial Main (match DomainKeyword/mybank) x error: refused; match DomainKeyword(mybank) using Main[DIRECT]; rules[3] [DOMAIN-KEYWORD,mybank,Nope] error: proxy [Nope] not found');
    expect(t).not.toContain('mybank'); expect(t).toContain('error: refused'); expect(t).toContain('using Main[DIRECT]'); expect(t).toContain('proxy [Nope] not found');
    expect(make().rule('RuleSet youtube')).toBe('RuleSet youtube'); expect(make().rule('AND ((Network,tcp) && (DstPort,443))')).toBe('AND ((Network,tcp) && (DstPort,443))'); expect(make().rule('Match')).toBe('Match');
  });
  it('removes whole links: IPv6 hosts, brackets and quotes inside', () => {
    for (const x of ['https://[2001:db8::1]:443/sub/abcdef', 'Get "https://sub.example/a(1)b/abcdef?x=1": EOF', 'https://sub.example/a(1)/abcdef', 'https://DE.example/abcdef']) { const t = make(['DE']).text(x); expect(t).not.toMatch(/abcdef|sub\.|2001/); expect(t).toContain('[ссылка скрыта]'); }
    expect(make().text('Get "https://sub.example/x": EOF')).toBe('Get "[ссылка скрыта]": EOF');
  });
  it('removes an address before a full stop and short LAN names', () => {
    expect(make().text('no route to 192.168.1.1.')).toBe('no route to [адрес 1].');
    const t = make().text('192.168.1.20:5000 --> nas:445 error: dial tcp nas:445: lookup nas: no such host; lookup nas on 127.0.0.11:53'); expect(t).not.toContain('nas'); expect(t).toContain('no such host');
  });
  it('leaves ordinary error text readable', () => { expect(make().text('dial tcp: i/o timeout, connection refused by peer')).toBe('dial tcp: i/o timeout, connection refused by peer'); });
  it('copes with 1500 node names', () => { const n = Array.from({ length: 1500 }, (_, i) => `Node (${i}) x`); const t = performance.now(); expect(make(n).text(n.join('\n'))).not.toContain('Node'); expect(performance.now() - t).toBeLessThan(1500); });
});
describe('whole report', () => {
  const t: ReportWords = { title: 'R', core: 'core', mode: 'mode', made: 'made', rules: (n, o) => `rules ${n}/${o}`, groups: 'G', subs: 'S', sets: 'RS', failures: () => 'F', errors: 'E', nodes: String, entries: String, none: 'none', noAnswer: 'no answer', ms: 'ms', updated: (s) => s, ruleWord: 'rule' };
  const input = (showSites: boolean): ReportInput => ({
    core: 'v1.19.36', panel: '1', mode: 'rule', at: 'now', since: 'then', rules: 5, disabledRules: 1,
    groups: [{ name: 'Main', type: 'Selector', path: ['AcmeVPN auto', '🇳🇱 NL-7'], ms: 0 }, { name: 'AcmeVPN auto', type: 'URLTest', path: ['🇳🇱 NL-7'], ms: 90 }],
    subscriptions: [{ name: 'AcmeVPN', nodes: 3, updated: 'x', error: 'get https://acme.example/sub?token=zzz9: 403' }], sets: [{ name: 'youtube', count: 4, updated: 'x' }],
    failures: [{ host: 'clinic.example.org', ip: false, count: 2, cause: 'timeout', group: '🇳🇱 NL-7', rule: 'DomainSuffix example.org', devices: ['192.168.1.20'], raw: '' }, { host: '5.6.7.8', ip: true, count: 1, cause: 'timeout', group: 'Main', rule: 'Match', devices: ['192.168.1.20'], raw: '' }],
    errors: ['dial nl7.acme.example:443 via 🇳🇱 NL-7 from Маша phone, secret s3cr3t at 192.168.1.1'], showSites,
  });
  const build = (s: boolean) => buildReport(input(s), t, make(['🇳🇱 NL-7'], ['s3cr3t', 'Маша phone', '192.168.1.1']));
  it('hides everything that identifies the user, in both modes', () => { for (const s of [false, true]) expect(build(s)).not.toMatch(/Acme|acme|NL-7|192\.168|5\.6\.7|s3cr3t|zzz9|Маша/); });
  it('shows opened sites only when asked', () => { expect(build(false)).not.toContain('clinic'); expect(build(true)).toContain('clinic.example.org ×2'); expect(build(true)).not.toContain('5.6.7.8'); });
  it('keeps GLOBAL readable: it is not a node', () => { const i = input(false); i.failures[0]!.group = 'GLOBAL'; expect(buildReport(i, t, make())).toContain('timeout; GLOBAL'); });
  it('keeps what a helper needs', () => { const x = build(false); expect(x).toContain('v1.19.36'); expect(x).toContain('no answer'); expect(x).toContain('youtube'); expect(x).toContain('Main (Selector)'); expect(x.match(/\[устройство 1\]/g)).toHaveLength(2); });
});
