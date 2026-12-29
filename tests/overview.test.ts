import { describe, expect, it } from 'vitest';
import type { ProxyProvider, RuleProvider } from '@/api/types';
import { findIssues } from '@/features/overview/issues';
import { aggregate, moveWidget, orderWidgets, pickGroups, WIDGETS } from '@/features/overview/live';
import type { Conn } from '@/stores/connections';

const now = 1.8e12; const D = 86400e3;
const conn = (p: Partial<Conn>) => ({ id: 'x', device: '10.0.0.2', site: 'a.com', exit: 'Media', chains: ['HK', 'Media'], upload: 0, download: 100, upSpeed: 0, downSpeed: 10, ...p }) as Conn;
const prov = (p: object) => ({ name: 'sub', vehicleType: 'HTTP', updatedAt: new Date(now - D).toISOString(), proxies: [{ name: 'n', history: [{ delay: 50 }] }], ...p }) as unknown as ProxyProvider;
const base = { status: 'online', hasSecret: true, providers: [] as ProxyProvider[], ruleProviders: [] as RuleProvider[], exits: [], now };
const kinds = (o: object) => findIssues({ ...base, ...o }).map((i) => i.kind);

describe('live lists', () => {
  it('merges addresses of one named device and finds its main exit', () => {
    const l = aggregate([conn({}), conn({ device: '10.0.0.3', exit: 'DIRECT', chains: ['DIRECT'], download: 900 }), conn({ device: '10.0.0.9', downSpeed: 5 })], (ip) => (ip === '10.0.0.9' ? ip : 'TV'), null);
    expect(l.devices.map((d) => [d.key, d.rate, d.conns, d.exit])).toEqual([['TV', 20, 2, 'DIRECT'], ['10.0.0.9', 5, 1, 'Media']]); expect(l.groups.get('Media')).toEqual({ rate: 15, conns: 2 }); expect(l.sites[0]!.device).toBe('TV');
  });
  it('keeps the order while a finger is down', () => {
    const id = (x: string) => x; let l = aggregate([conn({ device: 'a', downSpeed: 100 }), conn({ device: 'b', downSpeed: 1 })], id, null); const swapped = [conn({ device: 'a', downSpeed: 0 }), conn({ device: 'b', downSpeed: 900 }), conn({ device: 'c', downSpeed: 9999 })];
    for (let i = 0; i < 7; i++) l = aggregate(swapped, id, l, true); expect(l.devices.map((d) => d.key)).toEqual(['a', 'b']);
    for (let i = 0; i < 9; i++) { l = aggregate(swapped, id, l); expect(l.devices.map((d) => d.rate)).toEqual(l.devices.map((d) => d.rate).sort((x, y) => y - x)); } expect(l.devices.map((d) => d.key)).toEqual(['c', 'b', 'a']);
  });
});
it('widget order survives unknown, repeated and missing ids', () => {
  expect(orderWidgets(['sites', 'gone', 'sites'])).toEqual(['sites', ...WIDGETS.filter((w) => w !== 'sites')]); const o = orderWidgets([]); expect(moveWidget(o, 'traffic', -1)).toBe(o); expect(moveWidget(o, 'core', -1).slice(0, 2)).toEqual(['core', 'traffic']);
});
it('groups: favourites first, hidden skipped, GLOBAL only in global mode', () => {
  const g = { groups: ['A', 'B', 'H', 'C', 'GLOBAL'], hidden: (x: string) => x === 'H', favorites: ['C', 'gone'], chosen: null, mode: 'rule' };
  expect(pickGroups(g)).toEqual(['C', 'A', 'B']); expect(pickGroups({ ...g, mode: 'global' })[0]).toBe('GLOBAL'); expect(pickGroups({ ...g, chosen: ['H', 'C'] })).toEqual(['C', 'H']); expect(pickGroups({ ...g, chosen: [] })).toEqual([]);
});
describe('issues', () => {
  it('nothing to report', () => { expect(kinds({ providers: [prov({ subscriptionInfo: { Upload: 0, Download: 1, Total: 0, Expire: 0 } })], exits: [{ group: 'A', leaf: 'n', delay: undefined }] })).toEqual([]); });
  it('a lost core hides everything else', () => { expect(kinds({ status: 'lost', hasSecret: false })).toEqual(['lost']); });
  it('subscriptions', () => {
    const sub = (s: object) => kinds({ providers: [prov({ subscriptionInfo: { Upload: 0, Download: 0, Total: 100, Expire: 0, ...s } })] });
    expect(sub({ Expire: (now - 1) / 1000 })).toEqual(['subExpired']); expect(sub({ Expire: (now + 3 * D) / 1000 })).toEqual(['subExpires']); expect(sub({ Download: 60, Upload: 40 })).toEqual(['subOut']); expect(sub({ Download: 95 })).toEqual(['subLow']); expect(sub({ Download: 50 })).toEqual([]);
  });
  it('failing sources, worst first, one line per node', () => {
    expect(kinds({ hasSecret: false, providers: [prov({ proxies: [] }), prov({ name: 'b', proxies: [{ name: 'n', history: [{ delay: 0 }] }] }), prov({ name: 'c', updatedAt: new Date(now - 9 * D).toISOString() })], ruleProviders: [{ name: 'r', ruleCount: 0, vehicleType: 'HTTP' } as RuleProvider], exits: [{ group: 'A', leaf: 'n', delay: 0 }, { group: 'B', leaf: 'n', delay: 0 }] }))
      .toEqual(['exitDown', 'provEmpty', 'provDead', 'rulesEmpty', 'provStale', 'noSecret']);
  });
});
