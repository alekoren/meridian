import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection, Proxy, ProxyProvider } from '@/api/types';
import { type RequestOptions, setTransport } from '@/api/client';
import { ingest, resetConnectionsForTest } from '@/stores/connections';
import { deviceStats } from '@/stores/deviceStats';
import { clearHistory, type Delta, type Lease, queryHistory, Recorder } from '@/stores/history';
import { parseFlow, isReject } from '@/stores/logParse';
import { applyConfig, usePending } from '@/stores/pending';
import { buildState, loadProxies, readingOf, testGroup, testNodes, useProxies } from '@/stores/proxies';
import { useSession } from '@/stores/session';
import { deviceMatch, deviceValue } from '@/features/analytics/data';
import { readJson, writeJson } from '@/lib/storage';
import type { Configs } from '@/api/types';

const T = new Date(2026, 11, 29, 12, 0, 0).getTime();
const conn = (id: string, download: number, host = 'www.example.com'): Connection => ({ id, upload: 0, download, start: '2026-12-29T10:00:00+05:00', chains: ['HK', 'Media'], rule: 'Match', rulePayload: '', metadata: { network: 'tcp', type: 'Tun', sourceIP: '192.168.1.2', destinationIP: '', sourcePort: '1', destinationPort: '443', host, sniffHost: '' } as Connection['metadata'] });
const snap = (...c: Connection[]) => ({ downloadTotal: 0, uploadTotal: 0, memory: 0, connections: c.length ? c : null });

describe('sleep', () => {
  it('bytes of a long sleep are dropped even when /traffic came back well before /connections', () => {
    const lease: { l: Lease | null } = { l: null }; let bytes = 0;
    const r = new Recorder('a', () => lease.l, (l) => { lease.l = l; }, (b) => { for (const x of b.rows) bytes += x.down; });
    const d = (down: number): Delta => ({ c: { device: 'x', target: 'a.example.com', chains: ['HK'], rule: 'Match', rulePayload: '' }, up: 0, down });
    r.tick(T); r.add([d(10)], T + 100); const wake = T + 8 * 3600e3;
    for (let i = 0; i < 10; i++) r.tick(wake + i * 1000);
    r.add([d(5e9)], wake + 9500, T + 100);
    expect(bytes).toBe(10);
  });
});
describe('snapshots', () => {
  beforeEach(async () => { resetConnectionsForTest(); localStorage.clear(); useSession.setState({ activeId: `t${Math.random()}` }); await clearHistory(); });
  it('the store tells the recorder how long it had not seen the connections', async () => {
    ingest(snap(conn('a', 100)), T); ingest(snap(conn('a', 150)), T + 1000);
    ingest(snap(conn('b', 5)), T + 2000); // something else moved
    ingest(snap(conn('b', 5e9)), T + 8 * 3600e3);
    expect((await queryHistory(T - 864e5)).days.reduce((a, r) => a + r.down, 0)).toBe(55);
  });
  it('a site keeps its rule after the rarely used sites were dropped', () => {
    ingest(snap(), T);
    const small = conn('s', 1, 'small.test'); const many = Array.from({ length: 700 }, (_, i) => conn(`m${i}`, 1000, `site${i}.test`));
    ingest(snap(small), T + 1000); ingest(snap(small, ...many), T + 2000); ingest(snap({ ...small, download: 50 }, ...many), T + 3000);
    expect([...deviceStats().get('192.168.1.2')!.pairs.values()].find((p) => p.site === 'small.test')!.rule).toBe('Match');
  });
});
describe('localStorage is full', () => {
  afterEach(() => vi.restoreAllMocks());
  it('what this tab wrote last is read back, not the old stored value', () => {
    writeJson('q', 1); const s = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    writeJson('q', 2); expect(readJson('q', 0)).toBe(2);
    s.mockRestore(); localStorage.setItem('meridian:q', '3'); expect(readJson('q', 0)).toBe(3); // another tab saved later
  });
});
it('group names with brackets are told from the node', () => {
  const p = (via: string) => { const f = parseFlow(`[TCP] 192.168.1.20:5000 --> ads.example.com:443 match DomainSuffix(example.com) using ${via}`)!; return [f.group, f.node, isReject(f)]; };
  expect(p('Media[Node A]')).toEqual(['Media', 'Node A', false]); expect(p('Media[Node [x1]]')).toEqual(['Media', 'Node [x1]', false]);
  expect(p('[Ads][REJECT]')).toEqual(['[Ads]', 'REJECT', true]); expect(p('[EU] Video[Node A]')).toEqual(['[EU] Video', 'Node A', false]);
  expect(p('DIRECT')).toEqual(['DIRECT', 'DIRECT', false]);
});
it('a change made in another tab stays in the list to put back', async () => {
  const A = { ipv6: { from: false, to: true } };
  useSession.setState({ activeId: 'P', configs: { mode: 'rule', ipv6: true } as unknown as Configs }); usePending.setState({ changes: {} });
  localStorage.setItem('meridian:pending.P', JSON.stringify(A)); dispatchEvent(new StorageEvent('storage', { key: 'meridian:pending.P', newValue: JSON.stringify(A) }));
  let core: object = { mode: 'rule', ipv6: true };
  setTransport({ request: async <T,>(m: string, _p: string, o?: RequestOptions) => { if (m === 'PATCH') core = { ...core, ...(o!.body as object) }; return core as T; }, stream: () => () => {}, dispose: () => {} });
  await applyConfig({ mode: 'global' });
  expect(Object.keys(readJson('pending.P', {})).sort()).toEqual(['ipv6', 'mode']);
});
describe('latency', () => {
  const U = 'https://check.example.com/'; const h = (delay: number, time = '2026-12-29T10:00:00Z') => [{ time, delay }];
  const node = (delay?: number) => ({ name: 'n', type: 'Vless', alive: true, history: delay === undefined ? [] : h(delay, '2026-12-29T10:00:05Z'), extra: delay === undefined ? {} : { [U]: { alive: delay > 0, history: h(delay, '2026-12-29T10:00:05Z') } } }) as unknown as Proxy;
  const group = { name: 'G', type: 'URLTest', all: ['n'], now: 'n', fixed: '', testUrl: U, expectedStatus: '204', history: [], extra: {} } as unknown as Proxy;
  it('a node that answers with the wrong status ends up as the core sees it', async () => {
    let tested = false;
    setTransport({ request: async <T,>(_m: string, p: string) => { if (p.endsWith('/delay')) { tested = true; return { delay: 40 } as T; } return (p === '/group' ? { proxies: [group] } : p === '/proxies' ? { proxies: { G: group, n: node(tested ? 0 : undefined) } } : { providers: {} }) as T; }, stream: () => () => {}, dispose: () => {} });
    useProxies.setState({ ...useProxies.getInitialState(), ...buildState({ G: group, n: node() }, [] as ProxyProvider[]), loaded: true });
    await testGroup('G'); expect(readingOf(useProxies.getState().nodes.n, U).ms).toBe(0);
  });
  it('a list asked for before a test does not erase its result', async () => {
    let ok!: () => void; const wait = new Promise<void>((r) => { ok = r; });
    setTransport({ request: async <T,>(_m: string, p: string) => { if (p.endsWith('/delay')) return { delay: 40 } as T; if (p === '/proxies') { await wait; return { proxies: { n: node() } } as T; } return { providers: {}, proxies: [] } as T; }, stream: () => () => {}, dispose: () => {} });
    useProxies.setState({ ...useProxies.getInitialState(), ...buildState({ n: node() }, []), loaded: true });
    const l = loadProxies(); await testNodes(['n'], U); expect(readingOf(useProxies.getState().nodes.n, U).ms).toBe(40);
    ok(); await l; expect(readingOf(useProxies.getState().nodes.n, U).ms).toBe(40);
  });
});
it('a device in a link stands for all its addresses, and `core` for the router', () => {
  const names = { '192.168.1.20': 'Phone', 'fd00::5': 'Phone' }; const ips = ['', '192.168.1.20', 'fd00::5', '192.168.1.30'];
  const m = (v: string, n: Record<string, string> = names) => ips.filter(deviceMatch(v, n, 'Router'));
  expect(m('core')).toEqual(['']); expect(m('Router')).toEqual(['']); expect(m('fd00::5')).toEqual(['192.168.1.20', 'fd00::5']); expect(m('Phone')).toEqual(['192.168.1.20', 'fd00::5']); expect(m('192.168.1.30')).toEqual(['192.168.1.30']);
  expect(deviceValue('Router', names, 'Router')).toBe('core'); expect(deviceValue('Router', { '192.168.1.30': 'Router' }, 'Router')).toBe('Router'); expect(deviceValue('Phone', names, 'Router')).toBe('Phone');
});
