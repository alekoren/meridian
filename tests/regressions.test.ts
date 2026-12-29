import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type RequestOptions, setTransport } from '@/api/client';
import type { Connection, ConnectionsSnapshot, Proxy, ProxyProvider } from '@/api/types';
import { navigate, useLocation } from '@/app/router';
import { readJson, removeKey, writeJson } from '@/lib/storage';
import { ingest, resetConnectionsForTest, useConnections } from '@/stores/connections';
import { clearHistory, queryHistory } from '@/stores/history';
import { buildState, nodeKey, readingOf, selectNode, testProvider, useProxies } from '@/stores/proxies';
import { useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';

/** Fixes of 1.0.1 that no other test would miss. */
const traffic = vi.hoisted(() => new Set<(m: { up: number; down: number }) => void>());
vi.mock('@/stores/session', async (original) => {
  const real = await original<typeof import('@/stores/session')>();
  return { ...real, onTraffic: (f: (m: { up: number; down: number }) => void) => { traffic.add(f); return real.onTraffic(f); } };
});
const conn = (id: string, download: number, node = 'a'): Connection => ({ id, upload: 0, download, start: '2026-12-29T10:00:00+05:00', chains: [node, 'G'], rule: 'Match', rulePayload: '', metadata: { network: 'tcp', type: 'Tun', sourceIP: '192.168.1.2', destinationIP: '', sourcePort: '1', destinationPort: '443', host: 'www.example.com', sniffHost: '' } as Connection['metadata'] });
const snap = (...connections: Connection[]): ConnectionsSnapshot => ({ downloadTotal: 0, uploadTotal: 0, memory: 0, connections });
const tick = () => new Promise((r) => setTimeout(r, 5));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('history after sleep', () => {
  const T = new Date(2026, 11, 29, 2, 0, 0).getTime();
  beforeEach(async () => { resetConnectionsForTest(); localStorage.clear(); useSession.setState({ activeId: `t${Math.random()}` }); await clearHistory(); });
  it('the connections store passes on when it last saw them: /traffic is back earlier', async () => {
    ingest(snap(conn('x', 0)), T); ingest(snap(conn('x', 10)), T + 1000); ingest(snap(conn('x', 30)), T + 2000);
    const wake = T + 8 * 3600e3; vi.useFakeTimers({ toFake: ['Date'] });
    for (let i = 0; i < 10; i++) { vi.setSystemTime(wake + i * 1000); traffic.forEach((f) => f({ up: 0, down: 0 })); }
    ingest(snap(conn('x', 5e9)), wake + 9500); vi.useRealTimers();
    expect((await queryHistory(T - 864e5)).days.reduce((a, r) => a + r.down, 0)).toBe(30);
  });
});

it('after a refused write and a removal, a value saved by another tab is read', () => {
  localStorage.setItem('meridian:k', '1'); vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
  writeJson('k', 2); removeKey('k'); vi.restoreAllMocks(); expect(readJson('k', 0)).toBe(0);
  localStorage.setItem('meridian:k', '1'); expect(readJson('k', 0)).toBe(1);
});

it('where history refuses changes, sections still switch and a followed link wins', async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true; vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const box = document.createElement('div'); const root = createRoot(box); const Where = () => h('b', null, useLocation().route);
  act(() => root.render(h(Where))); act(() => navigate('proxies'));
  vi.spyOn(history, 'pushState').mockImplementation(() => { throw new DOMException('no', 'SecurityError'); });
  act(() => navigate('logs')); expect(location.hash).toBe('#/proxies'); expect(box.textContent).toBe('logs');
  await act(async () => { const done = new Promise((r) => addEventListener('hashchange', r, { once: true })); location.hash = '#/rules'; await done; });
  expect(box.textContent).toBe('rules'); act(() => root.unmount());
});

describe('proxies', () => {
  const node = (name: string, x: object = {}) => ({ name, type: 'Vless', alive: true, history: [], extra: {}, ...x }) as unknown as Proxy;
  it('a subscription test asks for its own status and ends up as the core sees it', async () => {
    const U = 'https://check.example.com/'; const history = [{ time: '2026-12-29T10:00:05Z', delay: 0 }]; const asked: RequestOptions[] = [];
    const provider = (tested: boolean) => ({ name: 'P', type: 'Proxy', vehicleType: 'HTTP', testUrl: U, expectedStatus: '204', proxies: [node('n', tested ? { history, extra: { [U]: { alive: false, history } } } : {})] }) as unknown as ProxyProvider;
    setTransport({ request: async <T,>(_m: string, p: string, o?: RequestOptions) => { if (/delay|healthcheck/.test(p)) { asked.push(o!); return { delay: 40 } as T; } return (p === '/providers/proxies' ? { providers: { P: provider(asked.length > 0) } } : { proxies: p === '/group' ? [] : {} }) as T; }, stream: () => () => {}, dispose: () => {} });
    useProxies.setState({ ...useProxies.getInitialState(), ...buildState({}, [provider(false)]), loaded: true });
    await testProvider('P');
    expect(asked).toHaveLength(1); expect(asked[0]!.query).toMatchObject({ url: U, expected: '204' });
    expect(readingOf(useProxies.getState().nodes[nodeKey('P', 'n')], U).ms).toBe(0);
  });
  it('a newer choice stops the closing of connections for the previous one', async () => {
    const group = { name: 'G', type: 'Selector', all: ['a', 'b', 'c'], now: 'a', history: [], extra: {} } as unknown as Proxy;
    const lists: ((s: ConnectionsSnapshot) => void)[] = []; const closed: string[] = []; const G = () => useProxies.getState().nodes.G!;
    setTransport({ request: async <T,>(m: string, p: string) => { if (m === 'DELETE') closed.push(p); return (p === '/group' ? { proxies: [G()] } : undefined) as T; }, stream: (_p: string, _q: object, cb: (m: never) => void) => { lists.push(cb as (s: ConnectionsSnapshot) => void); return () => {}; }, dispose: () => {} });
    useSettings.setState({ closeOnSwitch: true }); useConnections.setState({ loaded: true, paused: true });
    useProxies.setState({ ...useProxies.getInitialState(), ...buildState({ G: group, a: node('a'), b: node('b'), c: node('c') }, []), loaded: true });
    const first = selectNode('G', 'b'); await tick(); expect(lists).toHaveLength(1); // counts old connections, which takes a moment
    const second = selectNode('G', 'c'); await tick(); expect(lists).toHaveLength(2);
    lists.forEach((f) => f(snap(conn('old', 1, 'a'), conn('new', 1, 'c')))); await Promise.all([first, second]);
    expect(closed).toEqual(['/connections/old']);
  });
});
