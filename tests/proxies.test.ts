import { beforeEach, describe, expect, it } from 'vitest';
import { setTransport, type RequestOptions, type Transport } from '@/api/client';
import type { Proxy, ProxyGroup, ProxyProvider } from '@/api/types';
import { sectionsOf, sortKeys, statsOf, subscriptionView, toRows } from '@/features/proxies/logic';
import { buildState, cancelTests, chainKeys, connectionsOffMember, delayOf, leafKey, memberKeys, memberReading, nodeKey, readingOf, refreshGroups, resolveMembers, selectNode, testGroup, testNodes, unfixGroup, updateAllProviders, useProxies } from '@/stores/proxies';
import { useConnections } from '@/stores/connections';
import { useSettings } from '@/stores/settings';
import { useToasts } from '@/ui/toast';
import { ApiError } from '@/api/client';

const U = 'https://www.gstatic.com/generate_204'; const V = 'https://video.example/204';
const node = (name: string, x: Partial<Proxy> = {}) => ({ name, type: 'Vless', alive: true, history: [], extra: {}, udp: true, ...x }) as unknown as Proxy;
const group = (name: string, all: string[], x: Record<string, unknown> = {}) => ({ name, type: 'Selector', alive: true, history: [], extra: {}, all, now: all[0], hidden: false, icon: '', testUrl: '', ...x }) as unknown as ProxyGroup;
const prov = (name: string, names: string[], x: Partial<ProxyProvider> = {}) => ({ name, type: 'Proxy', vehicleType: 'HTTP', proxies: names.map((n) => node(n)), testUrl: '', expectedStatus: '*', ...x }) as ProxyProvider;
const rec = (l: Proxy[]) => Object.fromEntries(l.map((p) => [p.name, p]));
const at = (delay: number, time = '2026-12-29T10:00:00Z') => [{ time, delay }];

let calls: string[] = []; let reply: (method: string, path: string, o?: RequestOptions) => unknown;
class Fake implements Transport {
  async request<T>(method: string, path: string, o?: RequestOptions) { calls.push(`${method} ${decodeURIComponent(path)}`); return (await reply(method, path, o)) as T; }
  stream() { return () => {}; }
  dispose() {}
}
function load(a: Proxy[], b: ProxyProvider[] = []) {
  useProxies.setState({ ...useProxies.getInitialState(), ...buildState(rec(a), b), loaded: true });
  reply = (_m, p) => { if (p === '/group') return { proxies: Object.values(useProxies.getState().nodes).filter((x) => 'all' in x) }; if (p.includes('/delay') || p.includes('/healthcheck')) return { delay: 42 }; return undefined; };
}
beforeEach(() => { calls = []; setTransport(new Fake()); useSettings.setState({ testUrl: U, testConcurrency: 4, closeOnSwitch: false, favorites: [] }); useToasts.setState({ items: [] }); });
const S = () => useProxies.getState();
/** The connection list is running, so old connections are counted at once. */
const live = () => useConnections.setState({ loaded: true, paused: false, stream: 'open', active: [] });

describe('identity of nodes', () => {
  it('keeps same-named nodes of different providers apart', () => {
    load([group('G', ['a1', 'HK', 'b1', 'HK'])], [prov('B', ['b1', 'HK']), prov('A', ['a1', 'HK'])]);
    expect(memberKeys(S().nodes.G as ProxyGroup, S().index)).toEqual([nodeKey('A', 'a1'), nodeKey('A', 'HK'), nodeKey('B', 'b1'), nodeKey('B', 'HK')]);
  });
  it('infers the owner from neighbours when the group uses one provider', () => {
    const { index } = buildState({}, [prov('A', ['a1', 'HK']), prov('B', ['b1', 'HK', 'b2'])]);
    expect(resolveMembers(['HK', 'b1'], index)[0]).toBe(nodeKey('B', 'HK'));
    expect(resolveMembers(['b1', 'HK', 'b2'], index)[1]).toBe(nodeKey('B', 'HK'));
  });
  it('tests exactly one node through its provider and leaves the namesake alone', async () => {
    load([group('G', ['a1', 'HK'])], [prov('A', ['a1', 'HK']), prov('B', ['HK'])]);
    await testNodes([nodeKey('B', 'HK')], U);
    expect(calls).toEqual(['GET /providers/proxies/B/HK/healthcheck']);
    expect(readingOf(S().nodes[nodeKey('B', 'HK')], U).ms).toBe(42);
    expect(readingOf(S().nodes[nodeKey('A', 'HK')], U).ms).toBeUndefined();
    expect(readingOf(S().map.HK, U).ms).toBeUndefined();
  });
  it('drops synthetic providers', () => { expect(buildState({}, [prov('G', ['x'], { vehicleType: 'Compatible' })]).providers).toEqual([]); });
});

describe('chains', () => {
  it('follows nested groups and stops on a cycle', () => {
    load([group('A', ['B']), group('B', ['C']), group('C', ['A', 'n']), node('n')]);
    expect(chainKeys(S(), 'A')).toEqual(['A', 'B', 'C']);
    load([group('A', ['B']), group('B', ['n']), node('n')]); expect(leafKey(S(), 'A')).toBe('n');
  });
  it('has no leaf below a load balancer', () => { load([group('L', ['n'], { type: 'LoadBalance', now: undefined }), node('n')]); expect(chainKeys(S(), 'L')).toEqual(['L']); });
});

describe('readings', () => {
  it('does not borrow a failure measured on another URL', () => {
    const p = node('n', { history: at(0), extra: { [V]: { alive: false, history: at(0) } } });
    expect(readingOf(p, V).ms).toBe(0); expect(readingOf(p, U).ms).toBeUndefined();
  });
  it('marks a number from another URL', () => { expect(readingOf(node('n', { history: at(80), extra: { [V]: { alive: true, history: at(80) } } }), U)).toMatchObject({ ms: 80, other: true }); });
  it('keeps a failure for its own URL even if another URL works', () => { expect(readingOf(node('n', { history: at(80), extra: { [U]: { alive: false, history: at(0) }, [V]: { alive: true, history: at(80) } } }), U)).toMatchObject({ ms: 0 }); });
  it('uses plain history when the core reports no per-URL data', () => { expect(readingOf(node('n', { history: at(0) }), U).ms).toBe(0); });
  it('takes the fresher of a nested group and its node', () => {
    load([group('Out', ['In']), group('In', ['n'], { extra: { [U]: { alive: true, history: at(50, '2026-12-29T11:00:00Z') } } }), node('n', { extra: { [U]: { alive: true, history: at(90) } } })]);
    expect(memberReading(S(), 'In', U).ms).toBe(50); expect(delayOf(S().map, 'In')).toBe(50);
  });
});

describe('latency pool', () => {
  it('respects concurrency across overlapping calls and finishes clean', async () => {
    const names = Array.from({ length: 30 }, (_, i) => `n${i}`); load([group('G', names), ...names.map((n) => node(n))]);
    let now = 0; let peak = 0; const base = reply;
    reply = async (m, p, o) => { if (!p.includes('/delay')) return base(m, p, o); peak = Math.max(peak, ++now); await new Promise((r) => setTimeout(r, 2)); now--; return { delay: 10 }; };
    await Promise.all([testNodes(names.slice(0, 20)), testNodes(names.slice(10)), testNodes(names, V)]);
    expect(peak).toBe(4); expect(calls.length).toBe(60); expect(S().progress).toBeNull(); expect(S().testing.size).toBe(0);
  });
  it('records 504 as no answer but not 404', async () => {
    load([node('a'), node('b')]); reply = (_m, p) => { throw new ApiError('http', 'x', p.includes('/a/') ? 504 : 404); };
    await testNodes(['a', 'b']); expect(readingOf(S().nodes.a, U).ms).toBe(0); expect(readingOf(S().nodes.b, U).ms).toBeUndefined();
  });
  it('stops: no further requests, no bogus failures', async () => {
    const names = Array.from({ length: 20 }, (_, i) => `n${i}`); load(names.map((n) => node(n)));
    reply = (_m, _p, o) => new Promise((_r, no) => o?.signal?.addEventListener('abort', () => no(new ApiError('aborted', 'x'))));
    const run = testNodes(names); cancelTests(); await run;
    expect(calls.length).toBe(4); expect(S().progress).toBeNull(); expect(S().testing.size).toBe(0); expect(readingOf(S().nodes.n0, U).ms).toBeUndefined();
  });
  it('tests a group node by node on its own URL, never through the call that clears pins', async () => {
    load([group('G', ['a', 'REJECT', 'b'], { type: 'URLTest', fixed: 'b', testUrl: V }), node('a'), node('b'), node('REJECT')]);
    await testGroup('G'); expect(calls.filter((c) => c.includes('/group/'))).toEqual([]); expect(calls.some((c) => c.includes('REJECT'))).toBe(false);
    expect(readingOf(S().nodes.a, V)).toMatchObject({ ms: 42 }); expect((S().nodes.G as { fixed?: string }).fixed).toBe('b');
  });
});

describe('switching', () => {
  const now = () => (S().nodes.G as { now: string }).now;
  it('shows the choice at once and rolls back on error', async () => {
    load([group('G', ['a', 'b']), node('a'), node('b')]); reply = () => { throw new ApiError('http', 'nope', 400); };
    const p = selectNode('G', 'b'); expect(now()).toBe('b'); await p; expect(now()).toBe('a'); expect(S().pending).toEqual({}); expect(useToasts.getState().items.at(-1)?.tone).toBe('bad');
  });
  it('ends on the last of several quick taps', async () => {
    load([group('G', ['a', 'b', 'c']), node('a'), node('b'), node('c')]); const base = reply; const sent: unknown[] = [];
    reply = async (m, p, o) => { if (m === 'PUT') { await new Promise((r) => setTimeout(r, 3)); sent.push((o?.body as { name: string }).name); return; } return base(m, p, o); };
    await Promise.all([selectNode('G', 'b'), selectNode('G', 'c')]); expect(now()).toBe('c'); expect(sent.at(-1)).toBe('c');
  });
  it('ignores load balancers; unpin rolls back on error', async () => {
    load([group('G', ['a'], { type: 'LoadBalance' }), group('U', ['a'], { type: 'URLTest', fixed: 'a' }), node('a')]);
    await selectNode('G', 'a'); expect(calls).toEqual([]);
    reply = () => { throw new ApiError('http', 'x', 500); }; await unfixGroup('U'); expect((S().nodes.U as { fixed?: string }).fixed).toBe('a');
  });
  it('says so when the core keeps another node in spite of the pin', async () => {
    load([group('U', ['a', 'b'], { type: 'URLTest', fixed: '' }), node('a'), node('b')]);
    reply = (_m, p) => (p === '/group' ? { proxies: [group('U', ['a', 'b'], { type: 'URLTest', fixed: 'b', now: 'a' })] } : undefined);
    await selectNode('U', 'b'); expect(S().nodes.U).toMatchObject({ now: 'a', fixed: 'b' }); expect(useToasts.getState().items.at(-1)?.text).toContain('but a is in use now');
  });
  it('closes only connections of the group that use another node', () => {
    const c = (id: string, chains: string[]) => ({ id, chains });
    expect(connectionsOffMember([c('1', ['a', 'G']), c('2', ['b', 'G']), c('3', ['a', 'X']), c('4', ['a', 'In', 'G'])], 'G', 'b')).toEqual(['1', '4']);
  });
});

describe('subscriptions', () => {
  const day = 86400; const now = 1_800_000_000_000; const s = now / 1000;
  it('handles missing info and zeros', () => {
    expect(subscriptionView(undefined, now)).toBeNull(); expect(subscriptionView({ Upload: 0, Download: 0, Total: 0, Expire: 0 }, now)).toBeNull();
    const v = subscriptionView({ Upload: 1, Download: 2, Total: 0, Expire: 0 }, now)!; expect(v).toMatchObject({ used: 3, expired: false, exhausted: false }); expect(v.total).toBeUndefined(); expect(v.expire).toBeUndefined();
  });
  it('knows expired and exhausted', () => {
    expect(subscriptionView({ Upload: 5, Download: 6, Total: 10, Expire: s - 2 * day }, now)).toMatchObject({ exhausted: true, expired: true, ratio: 1, left: 0, days: -2 });
    expect(subscriptionView({ Upload: 0, Download: 1, Total: 10, Expire: s + 1.5 * day }, now)).toMatchObject({ days: 2, expired: false, left: 9 });
  });
  it('updates all and keeps an error per provider', async () => {
    load([], [prov('A', []), prov('B', []), prov('C', [], { vehicleType: 'Inline' })]);
    reply = (m, p) => { if (m === 'PUT' && p.endsWith('/A')) throw new ApiError('http', 'i/o timeout', 503); if (p === '/proxies') return { proxies: {} }; if (p === '/providers/proxies') return { providers: { A: prov('A', []), B: prov('B', []) } }; return undefined; };
    expect(await updateAllProviders()).toEqual({ ok: 1, failed: 1 }); expect(S().providerErrors).toEqual({ A: 'i/o timeout' }); expect(S().updateProgress).toBeNull(); expect(calls.some((c) => c.endsWith('/C'))).toBe(false);
  });
});

describe('list logic', () => {
  it('sorts by latency: measured, untested, dead; favourites first', () => {
    const e = (d: number) => ({ extra: { [U]: { alive: d > 0, history: at(d) } } });
    load([node('dead', e(0)), node('new'), node('slow', e(300)), node('fast', e(20)), node('fav', e(0))]); const v = S();
    expect(sortKeys(v, ['dead', 'new', 'slow', 'fast', 'fav'], U, 'latency', new Set(['fav']))).toEqual(['fav', 'fast', 'slow', 'new', 'dead']);
    expect(statsOf(v, ['dead', 'new', 'slow', 'REJECT'], U)).toEqual({ total: 4, ok: 1, dead: 1, unknown: 1 });
  });
  it('splits into sections and rows', () => {
    load([group('G', []), node('DIRECT')], [prov('A', ['x', 'y', 'z'])]); const sec = sectionsOf(S(), ['G', 'DIRECT', nodeKey('A', 'x'), nodeKey('A', 'y'), nodeKey('A', 'z')]);
    expect(sec.map((x) => x.id)).toEqual(['groups', 'config', 'p:A']); expect(toRows(sec, 2, new Set(['groups'])).map((r) => r.kind)).toEqual(['head', 'head', 'cells', 'head', 'cells', 'cells']);
  });
});

describe('choice and automatic mode in quick succession', () => {
  /** A core that answers slowly to PUT and quickly to DELETE. */
  function core(failDelete = false, failPut = false) {
    load([group('A', ['n1', 'n2'], { type: 'URLTest', fixed: '', now: 'n1' }), node('n1'), node('n2')]);
    live(); const st = { now: 'n1', fixed: '' }; const plain = reply;
    reply = async (m, p, o) => {
      if (m === 'PUT') { await new Promise((r) => setTimeout(r, 30)); if (failPut) throw new ApiError('http', 'put refused', 500); st.now = st.fixed = (o!.body as { name: string }).name; return undefined; }
      if (m === 'DELETE') { await new Promise((r) => setTimeout(r, 5)); if (failDelete) throw new ApiError('http', 'delete refused', 500); st.fixed = ''; st.now = 'n1'; return undefined; }
      if (p === '/group') return { proxies: [group('A', ['n1', 'n2'], { type: 'URLTest', ...st })] };
      return plain(m, p, o);
    };
    return st;
  }
  const A = () => { const g = S().nodes.A as unknown as { now: string; fixed: string }; return { now: g.now, fixed: g.fixed }; };
  it('ends in automatic mode when that was the last tap', async () => {
    const st = core(); const a = selectNode('A', 'n2'); await new Promise((r) => setTimeout(r, 5)); await Promise.all([a, unfixGroup('A')]);
    expect(st).toEqual({ now: 'n1', fixed: '' }); expect(A()).toEqual(st); expect(S().pending).toEqual({});
  });
  it('shows what the core really has when both requests fail', async () => {
    const st = core(true, true); await Promise.all([selectNode('A', 'n2'), new Promise((r) => setTimeout(r, 5)).then(() => unfixGroup('A'))]);
    expect(A()).toEqual(st); expect(S().pending).toEqual({});
  });
  it('ends on the node when it was tapped after automatic mode', async () => {
    const st = core(); await selectNode('A', 'n2'); await Promise.all([unfixGroup('A'), selectNode('A', 'n1')]);
    expect(st).toEqual({ now: 'n1', fixed: 'n1' }); expect(A()).toEqual(st);
  });
});

describe('names that every object has', () => {
  it('a group called constructor follows the core and is not waiting for anything', async () => {
    live(); load([group('constructor', ['a', 'b']), node('a'), node('b')]);
    expect(S().pending.constructor).toBeUndefined(); expect(S().providerErrors.toString).toBeUndefined();
    reply = (_m, p) => (p === '/group' ? { proxies: [group('constructor', ['a', 'b'], { now: 'b' })] } : undefined);
    await refreshGroups(); expect((S().nodes['constructor'] as unknown as { now: string }).now).toBe('b');
    await selectNode('constructor', 'a'); expect(S().pending.constructor).toBeUndefined();
  });
});
