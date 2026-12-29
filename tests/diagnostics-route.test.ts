import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { Proxy } from '@/api/types';
import { FailuresTab } from '@/features/dns/Failures';
import { Report } from '@/features/dns/Report';
import { RouteTab } from '@/features/dns/Route';
import { ingest } from '@/stores/connections';
import { clearFailures, flushLogsForTest, ingestLog } from '@/stores/logs';
import { buildState, useProxies } from '@/stores/proxies';
import { type RuleRow, useRules } from '@/stores/rules';
import { useSettings } from '@/stores/settings';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root; let box: HTMLElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const show = async (node: ReactNode, hash = '#/diagnostics') => { location.hash = hash; dispatchEvent(new HashChangeEvent('hashchange')); await act(async () => root.render(node)); await settle(); };
const card = (title: string) => [...document.querySelectorAll('.card')].find((x) => x.textContent!.startsWith(title))?.textContent;
const px = (name: string, type: string, o: object = {}) => ({ name, type, udp: true, alive: true, history: [], extra: {}, ...o }) as unknown as Proxy;
const conn = (id: string, host: string, exit: string, o: object = {}) => ({ id, metadata: { network: 'tcp', type: 'Tun', sourceIP: '192.168.1.5', destinationIP: '', sourcePort: '1', destinationPort: '443', host, dnsMode: 'normal', ...o }, upload: 1, download: 1, start: new Date(Date.now() - 6e4).toISOString(), chains: ['n1', exit], providerChains: [], rule: 'Match', rulePayload: '' });
const live = (...x: object[]) => ingest({ connections: x, uploadTotal: 0, downloadTotal: 0 } as unknown as Parameters<typeof ingest>[0], Date.now());
const rules = (...x: [string, string, string][]) => { const list = x.map(([type, payload, proxy], index) => ({ index, type, payload, proxy, size: -1, extra: { disabled: false } })) as unknown as RuleRow[]; vi.spyOn(api, 'rules').mockResolvedValue({ rules: list }); vi.spyOn(api, 'ruleProviders').mockResolvedValue({ providers: {} }); useRules.setState({ loaded: true, rules: list }); };
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  useSettings.setState({ lang: 'en' }); vi.spyOn(api, 'dnsQuery').mockResolvedValue({ Status: 0, Answer: [{ type: 1, data: '203.0.113.9', TTL: 60, name: '' }] } as Awaited<ReturnType<typeof api.dnsQuery>>);
  useProxies.setState({ ...buildState({ A: px('A', 'Selector', { all: ['n1'], now: 'n1' }), B: px('B', 'Selector', { all: ['n2'], now: 'n2' }), n1: px('n1', 'Vless'), n2: px('n2', 'Vless'), DIRECT: px('DIRECT', 'Direct') }, []), loaded: true });
  box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.restoreAllMocks(); live(); clearFailures(); });

it('a certain answer of the current rules comes before an older connection', async () => {
  rules(['DomainSuffix', 'example.com', 'B'], ['Match', '', 'A']); live(conn('1', 'www.example.com', 'A'));
  await show(h(RouteTab), '#/diagnostics?host=www.example.com');
  expect(card('By the rule list')).toContain('Goes to “B”'); expect(card('Current exit')).toContain('B'); expect(card('Current exit')).not.toContain('A'); expect(card('What happened')).toContain('A');
});
it('the connection stays first when the answer is not certain', async () => {
  rules(['ProcessName', 'x', 'A'], ['DomainSuffix', 'example.com', 'B']); live(conn('2', 'www.example.com', 'A'));
  await show(h(RouteTab), '#/diagnostics?host=www.example.com'); expect(card('Current exit')).toContain('A');
});
it('the connection stays first for a name from hosts:, and the page mentions that list', async () => {
  rules(['DomainSuffix', 'split.example', 'B'], ['Match', '', 'A']); live(conn('3', 'www.split.example', 'A', { dnsMode: 'hosts' }));
  await show(h(RouteTab), '#/diagnostics?host=www.split.example'); expect(card('Current exit')).toContain('A'); expect(card('By the rule list')).toContain('under hosts');
});
it('explains a placeholder address and offers no rule for it', async () => {
  rules(['Domain', 'x.y', 'A'], ['Match', '', 'B']); await show(h(RouteTab), '#/diagnostics?host=198.18.0.4');
  expect(card('By the rule list')).toContain('Cannot tell'); expect(card('By the rule list')).toContain('fake-ip'); expect(card('By the rule list')).not.toContain('Goes to'); expect(card('Current exit')).toBeUndefined(); expect(card('Send it elsewhere')).toBeUndefined();
});
it('never offers a rule for a device without an address', async () => {
  rules(['Match', '', 'A']); ingestLog({ level: 'warning', message: "[TCP] dial A (match Match/) mihomo --> sub.provider.example:443 error: dns resolve failed: couldn't find ip" } as unknown as Parameters<typeof ingestLog>[0]); flushLogsForTest();
  await show(h(FailuresTab)); const link = [...box.querySelectorAll('a')].map((a) => a.getAttribute('href')!).find((x) => x.includes('host=')); expect(link).toContain('sub.provider.example'); expect(link).not.toContain('mihomo');
  await show(h(RouteTab), '#/diagnostics?host=a.example.com&device=mihomo'); expect(box.querySelector('input[type=checkbox]')).toBeNull();
  await show(h(RouteTab), '#/diagnostics?host=a.example.com&device=192.168.1.5'); expect(box.querySelector('input[type=checkbox]')).not.toBeNull();
});
it('shows the latency of the node the group uses, not of its namesake in another subscription', async () => {
  const hk = (delay: number) => px('HK', 'Vless', { history: [{ time: '2026-01-01T00:00:00Z', delay }] }); const provider = (name: string, delay: number, more: string) => ({ name, type: 'Proxy', vehicleType: 'HTTP', proxies: [hk(delay), px(more, 'Vless')] });
  useProxies.setState({ ...buildState({ G: px('G', 'Selector', { all: ['HK', 'b1'], now: 'HK' }), DIRECT: px('DIRECT', 'Direct') }, [provider('PA', 0, 'a1'), provider('PB', 47, 'b1')] as unknown as Parameters<typeof buildState>[1]), loaded: true });
  rules(['Match', '', 'G']); await show(h(RouteTab), '#/diagnostics?host=a.example.com'); expect(card('Current exit')).toContain('47');
  await show(h(Report, { onClose() {} })); expect(document.querySelector('.dgn-report')!.textContent).toContain('G (Selector): [node 1], 47 ms');
});
