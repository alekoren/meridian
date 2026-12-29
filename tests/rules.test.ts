import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { Rule } from '@/api/types';
import { queryName } from '@/features/dns/explain';
import { configLine, neverHit, risk } from '@/features/rules/meta';
import { loadRules, setRulesDisabled, toRows, useRules } from '@/stores/rules';
import { connect, saveBackend } from '@/stores/session';

const rule = (type: string, payload: string, proxy: string, disabled = false, hitCount = 0): Rule => ({ type, payload, proxy, size: -1, extra: { disabled, hitCount, hitAt: '1970-01-01T00:00:00Z', missCount: 0, missAt: '1970-01-01T00:00:00Z' } }) as Rule;
const list = () => [rule('Domain', 'a.com', 'P'), rule('DomainSuffix', 'b.com', 'DIRECT'), rule('Match', '', 'P')].map((r, index) => ({ ...r, index }) as Rule);

describe('rule rows', () => {
  it('keeps the identity of unchanged rows only', () => {
    const a = toRows(list(), []); const changed = list(); changed[1] = { ...changed[1]!, extra: { ...changed[1]!.extra!, hitCount: 5 } }; const b = toRows(changed, a);
    expect(b[0]).toBe(a[0]); expect(b[2]).toBe(a[2]); expect(b[1]).not.toBe(a[1]); expect(b[1]!.extra!.hitCount).toBe(5);
  });
  it('numbers rules when the core does not', () => { expect(toRows([rule('Match', '', 'P')], [])[0]!.index).toBe(0); expect(toRows(null, [])).toEqual([]); });
});

describe('switching rules off', () => {
  beforeEach(() => { vi.restoreAllMocks(); useRules.setState({ rules: [], busyRules: new Set() }); });
  it('sends the position and checks the flag afterwards', async () => {
    const rows = toRows(list(), []); const after = list(); after[1] = { ...after[1]!, extra: { ...after[1]!.extra!, disabled: true } };
    vi.spyOn(api, 'rules').mockResolvedValueOnce({ rules: list() }).mockResolvedValueOnce({ rules: after }); const put = vi.spyOn(api, 'disableRules').mockResolvedValue(undefined as never);
    await setRulesDisabled([rows[1]!], true);
    expect(put).toHaveBeenCalledWith({ 1: true }); expect(useRules.getState().rules[1]!.extra!.disabled).toBe(true); expect(useRules.getState().busyRules.size).toBe(0);
  });
  it('does not touch another rule that took this position', async () => {
    const rows = toRows(list(), []); const put = vi.spyOn(api, 'disableRules').mockResolvedValue(undefined as never);
    vi.spyOn(api, 'rules').mockResolvedValue({ rules: [rule('Domain', 'new.com', 'P'), ...list()].map((r, index) => ({ ...r, index }) as Rule) });
    await expect(setRulesDisabled([rows[1]!], true)).rejects.toThrow('changed'); expect(put).not.toHaveBeenCalled(); expect(useRules.getState().rules).toHaveLength(4); expect(useRules.getState().busyRules.size).toBe(0);
  });
  it('reports a core that ignored the request', async () => {
    const rows = toRows(list(), []); vi.spyOn(api, 'rules').mockResolvedValue({ rules: list() }); vi.spyOn(api, 'disableRules').mockResolvedValue(undefined as never);
    await expect(setRulesDisabled([rows[0]!], true)).rejects.toThrow('not-applied');
  });
});

it('does not show the rules of the core that was left', async () => {
  vi.restoreAllMocks(); let refuse = (_: Error) => {};
  vi.stubGlobal('fetch', () => new Promise(() => {})); vi.spyOn(api, 'rules').mockResolvedValue({ rules: list() }); vi.spyOn(api, 'ruleProviders').mockReturnValue(new Promise((_, no) => { refuse = no; }));
  const [a, b] = ['a', 'b'].map((name) => saveBackend({ name, url: `http://${name}.test`, secret: '' })); void connect(a!); const load = loadRules(); await Promise.resolve();
  void connect(b!); refuse(new Error('aborted')); await load; vi.unstubAllGlobals();
  expect(useRules.getState()).toMatchObject({ loaded: false, rules: [] });
});

describe('rule meaning', () => {
  it('asks before cutting access', () => {
    expect(risk(rule('Match', '', 'P'))).toBe('match');
    for (const r of [rule('IPCIDR', '192.168.0.0/16', 'DIRECT'), rule('GeoIP', 'LAN', 'DIRECT'), rule('GeoSite', 'private', 'DIRECT'), rule('DomainSuffix', 'lan', 'DIRECT'), rule('RuleSet', 'private-ip', 'DIRECT')]) expect(risk(r)).toBe('lan');
    for (const r of [rule('DomainSuffix', 'plan', 'DIRECT'), rule('IPCIDR', '8.8.8.0/24', 'DIRECT'), rule('IPCIDR', '192.168.0.0/16', 'P'), rule('RuleSet', 'planets', 'DIRECT')]) expect(risk(r)).toBeNull();
  });
  it('writes rules as the config does', () => { expect(configLine(rule('IPCIDR', '1.1.1.0/24', 'P'))).toBe('IP-CIDR,1.1.1.0/24,P'); expect(configLine(rule('Match', '', 'P'))).toBe('MATCH,P'); expect(configLine(rule('SubRules', '(NETWORK,tcp)', 'sub'))).toBe('SUB-RULE,(NETWORK,tcp),sub'); });
  it('writes logic rules so that the core can read them back', () => {
    const line = (type: string, payload: string) => configLine(rule(type, payload, 'P'));
    expect(line('AND', '((RuleSet,ads) && (Network,tcp))')).toBe('AND,((RULE-SET,ads),(NETWORK,tcp)),P');
    expect(line('NOT', '(!(DomainSuffix,x.example))')).toBe('NOT,((DOMAIN-SUFFIX,x.example)),P');
    expect(line('AND', '((NOT,(!(SrcIPCIDR,10.0.0.0/8))) && (OR,((Network,udp) || (IPCIDR,1.1.1.0/24))))')).toBe('AND,((NOT,((SRC-IP-CIDR,10.0.0.0/8))),(OR,((NETWORK,udp),(IP-CIDR,1.1.1.0/24)))),P');
    expect(line('OR', '((ProcessNameRegex,(?i)foo.*(bar|baz)) || (DstPort,1-5))')).toBe('OR,((PROCESS-NAME-REGEX,(?i)foo.*(bar|baz)),(DST-PORT,1-5)),P');
  });
  it('does not call a rule unused when the core has no counters', () => { expect(neverHit({ type: 'Match', payload: '', proxy: 'P', size: -1 } as Rule)).toBe(false); expect(neverHit(rule('Match', '', 'P'))).toBe(true); });
});
describe('DNS questions', () => {
  it('takes links, names and addresses', () => { expect(queryName('https://Example.com/a?b', 'A')).toBe('example.com'); expect(queryName('192.168.1.5', 'PTR')).toBe('5.1.168.192.in-addr.arpa'); expect(queryName('2001:db8::1', 'PTR')).toMatch(/^1\.0\..*8\.b\.d\.0\.1\.0\.0\.2\.ip6\.arpa$/); expect(queryName('192.168.1.5', 'A')).toBeNull(); expect(queryName('', 'A')).toBeNull(); });
});
