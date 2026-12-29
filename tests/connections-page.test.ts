import { act, createElement as h, type FunctionComponent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '@/api/types';
import { useDeviceName } from '@/app/hooks';
import Page from '@/features/connections';
import { groupConns } from '@/features/connections/model';
import Devices from '@/features/devices';
import { aggregate } from '@/features/overview/live';
import { IpCheck } from '@/features/overview/IpCheck';
import { clearClosed, ingest, resetConnectionsForTest, useConnections } from '@/stores/connections';
import { useSettings } from '@/stores/settings';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root; let box: HTMLElement; let width = 1500;
const show = (c: FunctionComponent) => act(() => root.render(h(c)));
const raw = (id: string, sourceIP: string, bytes = 0, host = 'a.example.com'): Connection => ({ id, upload: 0, download: bytes, start: '2026-12-29T10:00:00Z', chains: ['Node A', 'Auto'], rule: 'Match', rulePayload: '',
  metadata: { network: 'tcp', type: 'TProxy', sourceIP, destinationIP: '203.0.113.7', sourcePort: '5000', destinationPort: '443', host, sniffHost: '', dnsMode: 'normal', process: '', processPath: '' } }) as unknown as Connection;
const snap = (now: number, ...connections: Connection[]) => act(() => ingest({ connections, uploadTotal: 0, downloadTotal: 0, memory: 0 } as never, now));
beforeEach(() => {
  width = 1500;
  vi.stubGlobal('matchMedia', (q: string) => { const min = /min-width: (\d+)/.exec(q); const max = /max-width: (\d+)/.exec(q); return { matches: min ? width >= Number(min[1]) : max ? width <= Number(max[1]) : false, addEventListener: () => {}, removeEventListener: () => {} }; });
  vi.stubGlobal('scrollTo', () => {}); vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); }; HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  localStorage.clear(); history.replaceState(null, '', '#/connections'); resetConnectionsForTest(); useSettings.setState({ lang: 'en', deviceNames: {}, closedLimit: 500 });
  box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the router and a device named Router', () => {
  const names = { '192.168.1.1': 'Router', '192.168.1.5': 'TV', '192.168.1.6': 'TV' };
  const all = () => ['127.0.0.1', '192.168.1.1', '192.168.1.5', '192.168.1.6'].map((ip, i) => raw(String(i), ip));
  it('are counted apart, addresses of one device together', () => {
    useSettings.setState({ deviceNames: names }); snap(1000, ...all());
    let nameOf = String as (ip: string) => string; show(() => { nameOf = useDeviceName(); return null; });
    const rows = useConnections.getState().active; const want = { Router: 1, 'Router (core)': 1, TV: 2 };
    expect(Object.fromEntries(groupConns(rows, 'device', nameOf, { key: 'age', desc: false }, false).map((g) => [g.key, g.count]))).toEqual(want);
    expect(Object.fromEntries(aggregate(rows, nameOf, null).devices.map((d) => [d.key, d.conns]))).toEqual(want);
    act(() => useSettings.setState({ lang: 'ru', deviceNames: { '192.168.1.1': 'Роутер' } })); show(() => { nameOf = useDeviceName(); return null; }); expect(nameOf('')).toBe('Роутер (ядро)');
    act(() => useSettings.setState({ deviceNames: {} })); show(() => { nameOf = useDeviceName(); return null; }); expect(nameOf('')).toBe('Роутер');
  });
  it('have different labels in the filter and on the device page', () => {
    useSettings.setState({ deviceNames: names }); snap(1000, ...all()); show(Page);
    expect([...box.querySelector('select')!.options].map((o) => [o.value, o.text])).toEqual([['', 'All devices'], ['core', 'Router (core)'], ['192.168.1.1', 'Router'], ['192.168.1.5', 'TV']]);
    history.replaceState(null, '', '#/devices?ip=core'); show(Devices); expect(box.querySelector('h1')!.textContent).toContain('Router (core)');
  });
});

it('the device list shows the router when it is the chosen one', () => {
  history.replaceState(null, '', '#/connections?device=core'); snap(1000, raw('1', '127.0.0.1'), raw('2', '192.168.1.5')); show(Page);
  const list = box.querySelector('select')!; expect(list.selectedOptions[0]!.text).toBe('Router'); expect(list.options).toHaveLength(3);
});

it('below 900 px the table starts without "Received", unless columns were chosen', () => {
  snap(1000, raw('1', '192.168.1.5'));
  const heads = (w: number) => { width = w; act(() => root.unmount()); root = createRoot(box); show(Page); return [...box.querySelectorAll('.con-th')].map((e) => e.querySelector('button')!.title); };
  const at1024 = heads(1024); expect(at1024).toContain('Received'); expect(heads(900)).toEqual(at1024); expect(heads(1366)).toEqual(at1024);
  expect(heads(899)).toEqual(at1024.filter((x) => x !== 'Received')); expect(heads(768)).toHaveLength(5);
  act(() => useSettings.getState().setUi('con.cols.tablet', ['target', 'download'])); expect(heads(768)).toEqual(['Destination', 'Received']);
});

describe('details of a connection that is in no list', () => {
  const card = () => document.querySelector('dialog')!; const closeBtn = () => [...card().querySelectorAll('button')].some((b) => b.textContent === 'Close connection');
  const open = () => { width = 1500; snap(1000, raw('1', '192.168.1.5', 100)); snap(2000, raw('1', '192.168.1.5', 200)); show(Page); act(() => (box.querySelector('.con-tr') as HTMLElement).click()); expect(closeBtn()).toBe(true); };
  it('says closed, with the last numbers and a time that stands still', () => {
    useSettings.setState({ closedLimit: 0 }); open(); snap(3000, raw('1', '192.168.1.5', 5000)); snap(4000);
    expect(closeBtn()).toBe(false); expect(card().textContent).toContain('Connection closed'); expect(card().querySelector('.con-now b')!.textContent).toBe('4.88\u00a0KB'); expect(card().querySelector('.con-now b + span')!.textContent).toMatch(/^0/);
    const text = card().textContent; snap(65_000); expect(card().textContent).toBe(text);
  });
  it('stays closed when the closed list is cleared', () => { open(); snap(4000); const text = card().textContent; act(clearClosed); snap(9000); expect(card().textContent).toBe(text); expect(closeBtn()).toBe(false); });
  it('stays open while there is no snapshot yet after a reconnect', () => { open(); act(() => resetConnectionsForTest()); expect(closeBtn()).toBe(true); snap(9000, raw('1', '192.168.1.5', 300)); expect(closeBtn()).toBe(true); });
});

it('an IP rule for a connection opened by name says where to put it', () => {
  snap(1000, raw('1', '192.168.1.5')); show(Page); act(() => (box.querySelector('.con-tr') as HTMLElement).click());
  const press = (s: string) => act(() => [...document.querySelectorAll('button')].find((b) => b.textContent === s)!.click()); press('Create a rule');
  const text = () => document.querySelector('.con-rule')!.textContent; expect(text()).toContain('at the top of the rules');
  act(() => [...document.querySelectorAll<HTMLElement>('.con-kind')].find((x) => x.textContent!.includes('IP-CIDR'))!.click());
  expect(text()).toContain('below the first IP rule'); expect(text()).not.toContain('Paste the line at the top');
});

describe('external address: was the request seen', () => {
  const host = 'www.cloudflare.com';
  const check = async (before: Connection[], after: Connection[]) => {
    vi.useFakeTimers(); resetConnectionsForTest(); snap(1000, ...before); vi.stubGlobal('fetch', async () => { snap(2000, ...after); return { text: async () => 'ip=203.0.113.9\nloc=DE\n' }; });
    show(IpCheck); await act(async () => { box.querySelector<HTMLElement>('.ovw-ipact button')!.click(); }); await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); return box.querySelector('.ovw-ipres p')!.textContent;
  };
  it('through a connection the browser used again', async () => { expect(await check([raw('1', '192.168.1.5', 10, host)], [raw('1', '192.168.1.5', 20, host)])).toContain('192.168.1.5'); });
  it('not through one that carried nothing', async () => { expect(await check([raw('1', '192.168.1.5', 10, host)], [raw('1', '192.168.1.5', 10, host)])).toContain('did not show'); });
  it('a new connection is the better proof', async () => { expect(await check([raw('1', '192.168.1.9', 10, host)], [raw('1', '192.168.1.9', 20, host), raw('2', '192.168.1.5', 5, host)])).toContain('192.168.1.5'); });
});
