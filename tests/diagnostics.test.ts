import { describe, expect, it } from 'vitest';
import type { Proxy, RuleProvider } from '@/api/types';
import { type Ctx, evalRule, inCidr, isFakeIp, lookup, parseIp, parseTarget, ruleLine, splitLogic, walk, wildcard } from '@/features/dns/explain';
import type { RuleRow } from '@/stores/rules';

const ctx = (o: Partial<Ctx> = {}): Ctx => ({ host: 'www.example.com', ips: ['203.0.113.9'], port: 443, network: 'tcp', src: null, sets: new Map(), ...o });
const r = (type: string, payload: string, proxy = 'A', disabled = false, index = 0): RuleRow => ({ index, type, payload, proxy, size: -1, extra: { disabled, hitCount: 0, hitAt: '', missCount: 0, missAt: '' } });
const list = (...x: RuleRow[]) => x.map((y, index) => ({ ...y, index }));
const px = (o: Record<string, Record<string, unknown>>) => Object.fromEntries(Object.entries(o).map(([name, v]) => [name, { name, udp: true, ...v }])) as unknown as Record<string, Proxy>;
const set = (o: Partial<RuleProvider>): RuleProvider => ({ name: 's', type: 'Rule', behavior: 'Domain', format: '', ruleCount: 5, vehicleType: 'HTTP', updatedAt: '', ...o });

describe('addresses', () => {
  it('parses v4, v6, mapped and rejects garbage', () => {
    expect(parseIp('10.0.0.1')).toEqual({ v: 4, n: 167772161n }); expect(parseIp('::ffff:10.0.0.1')?.v).toBe(4); expect(parseIp('::1')).toEqual({ v: 6, n: 1n });
    expect(parseIp('2001:db8::1')?.v).toBe(6); expect(parseIp('64:ff9b::1.2.3.4')?.n).toBe((0x64ff9bn << 96n) | 0x01020304n);
    for (const bad of ['256.1.1.1', '1::2::3', '1:2:3', 'abc', '', ':::']) expect(parseIp(bad)).toBeNull();
  });
  it('checks CIDR borders', () => {
    expect(inCidr(parseIp('10.0.0.255')!, '10.0.0.0/24')).toBe(true); expect(inCidr(parseIp('10.0.1.0')!, '10.0.0.0/24')).toBe(false);
    expect(inCidr(parseIp('2001:db8::1')!, '2001:db8::/32')).toBe(true); expect(inCidr(parseIp('1.1.1.1')!, '::/0')).toBe(false); expect(inCidr(parseIp('1.1.1.1')!, '0.0.0.0/0')).toBe(true);
    expect(inCidr(parseIp('1.1.1.1')!, 'x/8')).toBeNull(); expect(isFakeIp('198.18.0.5')).toBe(true); expect(isFakeIp('198.20.0.5')).toBe(false);
  });
});
describe('parseTarget', () => {
  it.each([
    ['Example.COM', 'example.com', false, 443], ['https://www.example.com/a?b=1', 'www.example.com', false, 443], ['http://example.com', 'example.com', false, 80], ['example.com:8443', 'example.com', false, 8443],
    ['https://example.com:443/x', 'example.com', false, 443], ['1.2.3.4', '1.2.3.4', true, 443], ['1.2.3.4:53', '1.2.3.4', true, 53], ['[2001:db8::1]:8080', '2001:db8::1', true, 8080], ['2001:db8::1', '2001:db8::1', true, 443],
    ['https://user:pass@example.com:81/', 'example.com', false, 81], ['пример.рф', 'xn--e1afmkfd.xn--p1ai', false, 443], ['tg://resolve.example', 'resolve.example', false, 443], ['example.com.', 'example.com', false, 443],
  ])('%s', (i, host, ip, port) => { expect(parseTarget(i)).toMatchObject({ host, ip, port }); });
  it('rejects text', () => { for (const x of ['', '  ', 'не открывается сайт', 'https://', '999.1.1.1', '12345']) expect(parseTarget(x)).toBeNull(); });
});
describe('lookup', () => {
  it('an empty answer is doubt, not a miss: names from hosts: are unknown to /dns/query', async () => {
    const ips = await lookup(async () => []); expect(ips).toBeNull(); expect(evalRule('IPCIDR', '192.168.1.0/24', ctx({ ips })).why).toBe('dns');
    expect(await lookup(async (t) => (t === 'AAAA' ? ['2001:db8::1'] : []))).toEqual(['2001:db8::1']); expect(await lookup(async () => { throw new Error('x'); })).toBeNull();
  });
});
describe('single rules', () => {
  // Every answer below was compared with the hit counters of mihomo 1.19.36.
  it('GEOIP private is wider than the LAN', () => {
    for (const ip of ['100.64.3.4', '198.18.0.7', '240.0.0.1', '192.0.2.1', '64:ff9b::1']) { const c = ctx({ host: '', ips: [ip], src: [ip] }); expect(evalRule('GeoIP', 'private', c).why).toBe('geoip'); expect(evalRule('SrcGeoIP', 'private', c).why).toBe('geoip'); expect(evalRule('GeoIP', 'lan', c).r).toBe(false); }
    expect(evalRule('GeoIP', 'private', ctx({ host: '', ips: ['192.168.1.1'] })).r).toBe(true); expect(evalRule('GeoIP', 'private', ctx({ host: '', ips: ['8.8.8.8'] })).r).toBe(false);
  });
  it('a set of own devices may be compared with the source', () => {
    const go = (behavior: string, payload: string[], o: Partial<Ctx>) => evalRule('RuleSet', 's', ctx({ sets: new Map([['s', set({ behavior, payload })]]), ...o }));
    for (const [b, p] of [['IPCIDR', ['192.168.1.5/32']], ['Classical', ['IP-CIDR,192.168.1.5/32,no-resolve']]] as const) {
      expect(go(b, [...p], { src: ['192.168.1.5'] })).toEqual({ r: null, why: 'swap' }); expect(go(b, [...p], { src: ['192.168.1.6'] }).r).toBe(false); expect(go(b, [...p], {}).why).toBe('swap');
      expect(go(b, [...p], { host: '', ips: ['192.168.1.5'], src: ['192.168.1.6'] }).why).toBe('swap');
    }
    expect(go('IPCIDR', ['10.0.0.0/8', '192.168.0.0/16', 'fc00::/7'], { src: ['192.168.1.5'] }).r).toBe(false); expect(go('IPCIDR', ['198.51.100.0/24'], {}).r).toBe(false);
  });
  it('domain set entries with a prefix and a label mask', () => {
    const go = (e: string, host: string) => evalRule('RuleSet', 's', ctx({ host, sets: new Map([['s', set({ payload: [e] })]]) })).r;
    expect(go('+.*.mix.example', 'k.mix.example')).toBe(true); expect(go('+.*.mix.example', 'z.k.mix.example')).toBe(true); expect(go('+.*.mix.example', 'mix.example')).toBe(false);
    expect(go('.dot.example', 'dot.example')).toBe(false); expect(go('.dot.example', 'a.b.dot.example')).toBe(true); expect(go('*.star.example', 'a.b.star.example')).toBe(false);
  });
  it('domains', () => {
    expect(evalRule('Domain', 'example.com', ctx()).r).toBe(false); expect(evalRule('DomainSuffix', 'example.com', ctx()).r).toBe(true); expect(evalRule('DomainSuffix', 'ample.com', ctx()).r).toBe(false);
    expect(evalRule('DomainKeyword', 'AMPL', ctx()).r).toBe(true); expect(evalRule('DomainRegex', '^www\\..*\\.com$', ctx()).r).toBe(true); expect(evalRule('DomainRegex', '(?i)^WWW', ctx()).r).toBe(true);
    expect(evalRule('DomainRegex', '\\Awww', ctx()).r).toBeNull(); expect(evalRule('DomainRegex', '(', ctx()).r).toBeNull(); expect(evalRule('DOMAIN-SUFFIX', 'example.com', ctx()).r).toBe(true);
  });
  it('wildcards', () => { expect(wildcard('*.example.com', 'www.example.com')).toBe(true); expect(wildcard('*.example.com', 'example.com')).toBe(false); expect(wildcard('ww?.*', 'www.a')).toBe(true); expect(wildcard('ww?', 'ww')).toBe(false); expect(wildcard('*', '')).toBe(true); expect(wildcard('a*b*c', 'aXbYbZc')).toBe(true); });
  it('a CIDR hit for a domain is doubtful because no-resolve is hidden, a miss is certain', () => {
    expect(evalRule('IPCIDR', '203.0.113.0/24', ctx())).toEqual({ r: null, why: 'noresolve' }); expect(evalRule('IPCIDR', '10.0.0.0/8', ctx()).r).toBe(false);
    expect(evalRule('IPCIDR', '203.0.113.0/24', ctx({ host: '' })).r).toBe(true); expect(evalRule('IPCIDR', '10.0.0.0/8', ctx({ ips: null }))).toEqual({ r: null, why: 'dns' });
    expect(evalRule('IPCIDR', '203.0.113.0/24', ctx({ ips: ['203.0.113.1', '1.1.1.1'] })).why).toBe('mixed'); expect(evalRule('IPCIDR', '0.0.0.0/0', ctx({ ips: [] })).r).toBe(false);
  });
  it('source needs a device', () => {
    expect(evalRule('SrcIPCIDR', '192.168.1.5/32', ctx()).why).toBe('device'); expect(evalRule('SrcIPCIDR', '192.168.1.5/32', ctx({ src: ['192.168.1.5'] })).r).toBe(true);
    expect(evalRule('SrcIPCIDR', '192.168.1.5/32', ctx({ src: ['192.168.1.6'] })).r).toBe(false); expect(evalRule('SrcIPCIDR', '192.168.1.5/32', ctx({ src: ['192.168.1.5', '192.168.1.6'] })).r).toBeNull();
  });
  it('ports, network, lan, geo', () => {
    expect(evalRule('DstPort', '80/443', ctx()).r).toBe(true); expect(evalRule('DstPort', '1000-2000,8443', ctx()).r).toBe(false); expect(evalRule('Network', 'UDP', ctx()).r).toBe(false);
    expect(evalRule('GeoIP', 'lan', ctx()).r).toBe(false); expect(evalRule('GeoIP', 'nl', ctx()).why).toBe('geoip'); expect(evalRule('GeoSite', 'x', ctx()).why).toBe('geosite'); expect(evalRule('GeoSite', 'x', ctx({ host: '' })).r).toBe(false); expect(evalRule('SomethingNew', 'x', ctx()).r).toBeNull();
  });
  it('logic in both the API and the config notation', () => {
    expect(splitLogic('((Network,udp) && (DstPort,443))')).toEqual(['Network,udp', 'DstPort,443']); expect(splitLogic('((A,(b)),(C,d))')).toEqual(['A,(b)', 'C,d']); expect(splitLogic('((')).toBeNull();
    const q = '((Network,udp) && (DstPort,443))'; expect(evalRule('AND', q, ctx()).r).toBe(false); expect(evalRule('AND', q, ctx({ network: 'udp' })).r).toBe(true);
    expect(evalRule('AND', '((NETWORK,tcp),(RULE-SET,x))', ctx()).r).toBeNull(); expect(evalRule('AND', '((NETWORK,udp),(RULE-SET,x))', ctx()).r).toBe(false);
    expect(evalRule('OR', '((RuleSet,x) || (DstPort,443))', ctx()).r).toBe(true); expect(evalRule('OR', '((RuleSet,x) || (DstPort,1))', ctx()).r).toBeNull();
    expect(evalRule('NOT', '(!(DomainSuffix,example.com))', ctx()).r).toBe(false); expect(evalRule('NOT', '((DOMAIN,x.y))', ctx()).r).toBe(true); expect(evalRule('NOT', '(!(GeoIP,cn))', ctx()).r).toBeNull();
    expect(evalRule('AND', '((OR,((DstPort,1) || (DstPort,443))) && (Network,tcp))', ctx()).r).toBe(true);
    expect(evalRule('SubRules', '(OR,((NETWORK,udp),(DST-PORT,1)))', ctx()).r).toBe(false); expect(evalRule('SubRules', '(OR,((NETWORK,udp),(DST-PORT,443)))', ctx()).why).toBe('sub');
    expect(evalRule('SubRules', '(NETWORK,tcp)', ctx()).why).toBe('sub'); expect(evalRule('SubRules', '(NETWORK,udp)', ctx()).r).toBe(false);
  });
  it('rule sets: inline contents are checked, others are not', () => {
    const s = (o: Partial<RuleProvider>, c: Partial<Ctx> = {}) => evalRule('RuleSet', 's', ctx({ sets: new Map([['s', set(o)]]), ...c }));
    expect(s({}).why).toBe('list'); expect(s({ ruleCount: 0 }).r).toBe(false); expect(s({}, { host: '' }).r).toBe(false);
    expect(s({ payload: ['+.example.com'] }).r).toBe(true); expect(s({ payload: ['*.com', 'example.com'] }).r).toBe(false); expect(s({ payload: ['*.example.com'] }).r).toBe(true);
    expect(s({ behavior: 'Classical', payload: ['DOMAIN,a.b', 'DOMAIN-SUFFIX,example.com'] }).r).toBe(true); expect(s({ behavior: 'Classical', payload: ['GEOIP,cn'] }).r).toBeNull(); expect(s({ behavior: 'IPCIDR', payload: ['10.0.0.0/8'] }).r).toBe(false);
  });
});
it('an extra field of a set entry is ignored like in the core, but src is not', () => {
  const go = (e: string) => evalRule('RuleSet', 's', ctx({ sets: new Map([['s', set({ behavior: 'Classical', payload: [e] })]]) })).r;
  for (const e of ['DOMAIN,www.example.com,Proxy', 'DOMAIN-SUFFIX,example.com,Proxy', 'DOMAIN-KEYWORD,ampl,Proxy', 'DOMAIN-WILDCARD,*.example.com,Proxy', 'NETWORK,tcp,Proxy']) expect(go(e), e).toBe(true);
  expect(go('NETWORK,udp,Proxy')).toBe(false); expect(go('IP-CIDR,203.0.113.0/24,src')).toBeNull();
});
it('does not guess about \\p in a pattern', () => { expect(evalRule('DomainRegex', '^\\p{L}+\\.', ctx()).why).toBe('regex'); expect(evalRule('DomainRegex', '^\\P{L}', ctx()).why).toBe('regex'); });
describe('walk', () => {
  const map = px({ A: { all: ['n'], now: 'n' }, B: { all: ['n'], now: 'n' }, n: { type: 'Vless' }, DIRECT: { type: 'Direct' }, PASS: { type: 'Pass' }, NoUdp: { type: 'Http', udp: false } });
  it('is exact when everything above was checked', () => { expect(walk(list(r('Domain', 'x.y'), r('DomainSuffix', 'example.com', 'B'), r('Match', '')), ctx(), map)).toMatchObject({ certainty: 'exact', target: 'B', rule: { index: 1 }, doubts: [] }); });
  it('is probable when a set above may catch it, and says which', () => { const v = walk(list(r('RuleSet', 's', 'A'), r('DomainSuffix', 'example.com', 'B')), ctx(), map); expect(v.certainty).toBe('probable'); expect(v.doubts.map((d) => [d.rule.index, d.why])).toEqual([[0, 'list']]); });
  it('the exit is certain when every doubt leads there too', () => { expect(walk(list(r('RuleSet', 's', 'B'), r('DomainSuffix', 'example.com', 'B')), ctx(), map)).toMatchObject({ certainty: 'exact', sameTarget: true }); });
  it('is unknown when only the catch-all is left under many sets', () => { expect(walk(list(r('RuleSet', '1'), r('RuleSet', '2'), r('GeoSite', '3'), r('Match', '', 'B')), ctx(), map).certainty).toBe('unknown'); });
  it('skips disabled rules, PASS, missing targets and nodes without UDP like the core', () => {
    expect(walk(list(r('Match', '', 'A', true), r('Match', '', 'B')), ctx(), map).target).toBe('B');
    const v = walk(list(r('DomainSuffix', 'com', 'PASS'), r('DomainSuffix', 'com', 'gone'), r('Match', '', 'A')), ctx(), map); expect(v.target).toBe('A'); expect(v.passed).toHaveLength(1);
    expect(walk(list(r('DomainSuffix', 'com', 'NoUdp'), r('Match', '', 'A')), ctx({ network: 'udp' }), map)).toMatchObject({ target: 'A', passed: [{ why: 'udp' }] });
  });
  it('says nothing certain about a placeholder address: the core applies the rules of the name behind it', () => {
    const go = (ip: string) => walk(list(r('Domain', 'x.y', 'A'), r('Match', '', 'B')), ctx({ host: '', ips: [ip] }), map).certainty;
    expect(go('198.18.0.4')).toBe('unknown'); expect(go('fdfe:dcba:9876::4')).toBe('unknown'); expect(go('203.0.113.4')).toBe('exact');
  });
  it('goes direct when nothing matches', () => { expect(walk(list(r('Domain', 'x.y')), ctx(), map)).toMatchObject({ rule: null, target: 'DIRECT', certainty: 'exact' }); });
  it('handles 10000 rules quickly', () => { const many = Array.from({ length: 10000 }, (_, i) => r(i % 2 ? 'IPCIDR' : 'DomainSuffix', i % 2 ? `10.${i % 250}.0.0/16` : `h${i}.example`, 'A', false, i)); const t = performance.now(); walk([...many, r('Match', '', 'B', false, 10000)], ctx(), map); expect(performance.now() - t).toBeLessThan(500); });
});
describe('ruleLine', () => {
  it('drops the zone of a local address', () => { expect(ruleLine({ host: 'a.b', ip: false, devices: ['fe80::1%br0'], target: 'G' })).toBe('- AND,((SRC-IP-CIDR,fe80::1/128),(DOMAIN,a.b)),G'); });
  it.each([
    [{ host: 'a.example.com', ip: false, target: 'G' }, '- DOMAIN,a.example.com,G'], [{ host: 'a.example.com', ip: false, site: 'example.com', target: 'G' }, '- DOMAIN-SUFFIX,example.com,G'],
    [{ host: '1.2.3.4', ip: true, target: 'G' }, '- IP-CIDR,1.2.3.4/32,G,no-resolve'], [{ host: '2001:db8::1', ip: true, target: 'G' }, '- IP-CIDR6,2001:db8::1/128,G,no-resolve'],
    [{ host: 'a.b', ip: false, devices: ['192.168.1.2'], target: 'G' }, '- AND,((SRC-IP-CIDR,192.168.1.2/32),(DOMAIN,a.b)),G'],
    [{ host: 'a.b', ip: false, devices: ['192.168.1.2', '192.168.1.3'], target: 'G' }, '- AND,((OR,((SRC-IP-CIDR,192.168.1.2/32),(SRC-IP-CIDR,192.168.1.3/32))),(DOMAIN,a.b)),G'],
    [{ host: 'a.b', ip: false, target: "It's #1: x" }, "- 'DOMAIN,a.b,It''s #1: x'"],
  ])('%o', (o, line) => { expect(ruleLine(o)).toBe(line); });
});
