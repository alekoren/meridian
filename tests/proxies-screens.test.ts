import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setTransport, type RequestOptions } from '@/api/client';
import type { Proxy, ProxyProvider } from '@/api/types';
import Overview from '@/features/overview';
import { GroupDetail } from '@/features/proxies/GroupDetail';
import { NodeSheet } from '@/features/proxies/NodeSheet';
import { Providers } from '@/features/proxies/Providers';
import { type Conn, useConnections } from '@/stores/connections';
import { buildState, nodeKey, useProxies } from '@/stores/proxies';
import { useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const U = 'https://www.gstatic.com/generate_204'; const V = 'https://strict.example/204';
const tested = (url: string, delay: number) => ({ [url]: { alive: delay > 0, history: [{ time: '2026-12-29T10:00:00Z', delay }] } });
const node = (name: string, x = {}) => ({ name, type: 'Vless', alive: true, history: [], extra: {}, udp: true, ...x }) as unknown as Proxy;
const group = (name: string, all: string[], x = {}) => node(name, { type: 'Selector', all, now: all[0], hidden: false, icon: '', testUrl: '', ...x });
const prov = (name: string, proxies: Proxy[], x = {}) => ({ name, type: 'Proxy', vehicleType: 'HTTP', proxies, testUrl: '', expectedStatus: '*', ...x }) as unknown as ProxyProvider;
let core: { proxies: Proxy[]; providers: ProxyProvider[] }; let sent: [string, RequestOptions | undefined][]; let root: Root; let box: HTMLElement;
const load = (proxies: Proxy[], providers: ProxyProvider[] = []) => { core = { proxies, providers }; useProxies.setState({ ...useProxies.getInitialState(), ...buildState(Object.fromEntries(proxies.map((p) => [p.name, p])), providers), loaded: true }); };
const show = (n: ReactNode) => act(async () => root.render(n));
const count = (path: string) => sent.filter(([p]) => p === path).length;
const pointer = (type: string, el: EventTarget) => act(async () => { el.dispatchEvent(new Event(type, { bubbles: true })); });

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  for (const [k, v] of [['clientWidth', 320], ['clientHeight', 700], ['offsetWidth', 320], ['offsetHeight', 700]] as const) vi.spyOn(HTMLElement.prototype, k, 'get').mockReturnValue(v);
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); }; HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  sent = [];
  setTransport({
    request: async <T,>(_m: string, p: string, o?: RequestOptions) => {
      sent.push([p, o]);
      return (p === '/proxies' ? { proxies: Object.fromEntries(core.proxies.map((x) => [x.name, x])) } : p === '/providers/proxies' ? { providers: Object.fromEntries(core.providers.map((x) => [x.name, x])) } : p === '/group' ? { proxies: core.proxies.filter((x) => 'all' in x) } : p === '/rules' ? { rules: [] } : p === '/providers/rules' ? { providers: {} } : { delay: 20 }) as T;
    }, stream: () => () => {}, dispose() {},
  });
  useSettings.setState({ testUrl: U, lang: 'en', overviewHidden: ['ip', 'traffic', 'core'], favorites: [], deviceNames: {} });
  useSession.setState({ status: 'online', configs: { mode: 'rule' } as never }); useConnections.setState({ ...useConnections.getInitialState(), loaded: true });
  box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); setTransport(null); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const row = (name: string) => [...box.querySelectorAll('.ovw-group')].find((x) => x.querySelector('b')?.textContent === name)!;

it('the overview learns by itself that a node stopped answering', async () => {
  vi.useFakeTimers(); load([group('G', ['n']), node('n', { extra: tested(U, 40) })]); await show(h(Overview)); await act(async () => { await vi.advanceTimersByTimeAsync(0); }); expect(row('G').textContent).toContain('40'); expect(box.querySelector('.ovw-attn')).toBeNull();
  core.proxies[1] = node('n', { extra: { [U]: { alive: false, history: [{ time: '2026-12-29T11:00:00Z', delay: 0 }] } } }); const before = count('/proxies');
  await act(async () => { await vi.advanceTimersByTimeAsync(61_000); }); expect(count('/proxies')).toBe(before + 1); expect(box.querySelector('.ovw-attn')?.textContent).toContain('n');
  useProxies.setState({ progress: { done: 0, total: 1 } }); await act(async () => { await vi.advanceTimersByTimeAsync(61_000); }); expect(count('/proxies')).toBe(before + 1);
});
it('the overview shows the node of the right subscription', async () => {
  load([group('G', ['b1', 'HK'], { now: 'HK' })], [prov('A', [node('HK', { extra: tested(U, 0) })]), prov('B', [node('b1'), node('HK', { extra: tested(U, 77) })])]);
  await show(h(Overview)); expect(row('G').textContent).toContain('77'); expect(box.querySelector('.ovw-attn')).toBeNull();
});
it('the overview names the pinned node when another one works', async () => {
  load([group('Dead', ['a', 'b'], { type: 'URLTest', fixed: 'b' }), group('Good', ['a', 'b'], { type: 'URLTest', fixed: 'a' }), group('Auto', ['a', 'b'], { type: 'URLTest', fixed: '' }), node('a'), node('b')]); await show(h(Overview));
  expect(row('Dead').textContent).toContain('a, pinned to b'); expect(row('Good').textContent).toContain('a, pinned by hand'); expect(row('Auto').textContent).not.toContain('pinned');
});
it('the overview lists follow again when the button is released outside of them', async () => {
  load([]); await show(h(Overview)); const list = () => [...box.querySelectorAll('.ovw-devices .ovw-tname')].map((x) => x.textContent);
  const feed = (...ips: string[]) => act(async () => useConnections.setState({ active: ips.map((ip, i) => ({ id: ip, device: ip, target: 'x.example', site: 'x.example', exit: 'n', chains: ['n'], upSpeed: 0, downSpeed: 90000 - i * 30000, upload: 0, download: 1, metadata: {} }) as unknown as Conn) }));
  await feed('192.168.1.2'); const flow = box.querySelector('.ovw-flow')!;
  await pointer('pointerdown', flow); for (let i = 0; i < 2; i++) await feed('192.168.1.3', '192.168.1.2'); expect(list()).toEqual(['192.168.1.2']);
  await pointer('pointerup', document.body); for (let i = 0; i < 2; i++) await feed('192.168.1.3', '192.168.1.2'); expect(list()).toEqual(['192.168.1.3', '192.168.1.2']);
});
it("the overview row of the router leads to the router's own connections", async () => {
  load([]); useSettings.setState({ deviceNames: { '192.168.1.2': 'TV' } }); await show(h(Overview));
  await act(async () => useConnections.setState({ active: ['', '192.168.1.2'].map((d) => ({ id: d, device: d, target: 'x.example', site: 'x.example', exit: 'n', chains: ['n'], upSpeed: 0, downSpeed: 5000, upload: 0, download: 1, metadata: {} }) as unknown as Conn) }));
  const to = Object.fromEntries([...box.querySelectorAll('.ovw-devices a.ovw-top')].map((a) => [a.querySelector('.ovw-tname')!.textContent, a.getAttribute('href')]));
  expect(to).toEqual({ Router: '#/connections?device=core', TV: '#/connections?device=TV' });
});

const expected = () => sent.filter(([p]) => /delay|healthcheck/.test(p)).map(([p, o]) => `${p} ${String(o?.query?.expected ?? '-')}`);
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').includes(label))!;
it('a single test sends the expected status of the group, of the subscription or of the sheet', async () => {
  const strict = { type: 'URLTest', fixed: '', testUrl: V, expectedStatus: '204' }; load([group('S', ['n'], strict), node('n', { extra: tested(V, 40) })], [prov('P', [node('p', { extra: tested(V, 50) })], { testUrl: V, expectedStatus: '200/204' })]);
  const none = () => {}; const g = useProxies.getState().nodes.S as never;
  await show(h(GroupDetail, { g, query: '', test: () => true, phone: false, elsewhere: [], onBack: none, onJump: none, onOpen: none, onInfo: none, onOptions: none }));
  const heads = [...box.querySelectorAll<HTMLElement>('.prx-head button')].find((b) => b.textContent?.includes('40'))!; await act(async () => heads.click()); expect(expected()).toEqual(['/proxies/n/delay 204']);
  const cell = (ms: string) => [...box.querySelectorAll<HTMLElement>('.prx-cell .prx-lat button')].find((b) => b.textContent?.includes(ms))!;
  sent = []; await act(async () => cell('40').click()); expect(expected()).toEqual(['/proxies/n/delay 204']);
  sent = []; await show(h(NodeSheet, { target: { key: 'n', group: 'S' }, onClose: none, onOpenGroup: none })); await act(async () => button('Test').click()); expect(expected()).toEqual(['/proxies/n/delay 204']);
  sent = []; await show(h(NodeSheet, { target: { key: nodeKey('P', 'p'), url: V, expected: '200/204' }, onClose: none, onOpenGroup: none })); await act(async () => button('Test').click()); expect(expected()).toEqual(['/providers/proxies/P/p/healthcheck 200/204']);
  sent = []; await show(h(Providers, { query: '', test: () => true, onInfo: none })); await act(async () => box.querySelector<HTMLElement>('.prx-prov-name')!.click());
  await act(async () => cell('50').click()); expect(expected()).toEqual(['/providers/proxies/P/p/healthcheck 200/204']);
});
it('the list of a group marks the node in use and the pinned one', async () => {
  load([group('G', ['a', 'b', 'c'], { type: 'URLTest', fixed: 'b' }), node('a'), node('b'), node('c')]); await show(h(Overview)); await act(async () => (row('G') as HTMLElement).click());
  const badges = Object.fromEntries([...document.querySelectorAll('.ovw-node')].map((x) => [x.querySelector('.ovw-gname')!.textContent, x.querySelector('.badge')?.textContent ?? '']));
  expect(badges).toEqual({ a: 'current', b: 'pinned by hand', c: '' }); expect(document.querySelectorAll('.ovw-node .ovw-check svg').length).toBe(1);
});
