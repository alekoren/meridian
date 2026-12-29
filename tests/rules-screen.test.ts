import { act, createElement as h, type FunctionComponent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { Configs, Rule, RuleProvider } from '@/api/types';
import { href, navigate } from '@/app/router';
import CorePage from '@/features/config';
import RulesPage from '@/features/rules';
import { hidesWords, m as words } from '@/features/rules/meta';
import { usePending } from '@/stores/pending';
import { useRules } from '@/stores/rules';
import { saveBackend, useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';
import { useConfirm, useToasts } from '@/ui/toast';

const NOW = Date.parse('2026-01-01T12:00:00Z');
const rule = (type: string, payload: string, proxy = 'P', hitAt = 0, missCount = 0) => ({ type, payload, proxy, size: -1, extra: { disabled: false, hitCount: hitAt ? 1 : 0, hitAt: new Date(hitAt).toISOString(), missCount, missAt: '1970-01-01T00:00:00Z' } }) as Rule;
let core: Rule[]; let sets: RuleProvider[]; let root: Root | null = null; let box: HTMLElement;
const poll = (ms = 10_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const open = async (hash: string, page: FunctionComponent = RulesPage) => {
  if (root) act(() => root!.unmount());
  act(() => navigate('rules')); history.replaceState(null, '', hash); dispatchEvent(new Event('hashchange'));
  root = createRoot(box); act(() => root!.render(h(page))); await poll(0);
};
const button = (name: RegExp) => [...document.querySelectorAll('button')].find((b) => name.test(b.textContent!.trim()))!;
const click = (el: Element) => act(async () => { (el as HTMLElement).click(); await vi.advanceTimersByTimeAsync(0); });
const shown = () => [...box.querySelectorAll('.rul-list .rul-what b')].map((b) => b.textContent);

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers({ now: NOW });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }); vi.stubGlobal('scrollTo', () => {});
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); }; HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  useRules.setState(useRules.getInitialState(), true); useSettings.setState({ lang: 'en', ui: {} } as never); useToasts.setState({ items: [] });
  sets = []; vi.spyOn(api, 'rules').mockImplementation(async () => ({ rules: core.map((r, index) => ({ ...r, index })) as Rule[] })); vi.spyOn(api, 'ruleProviders').mockImplementation(async () => ({ providers: Object.fromEntries(sets.map((s) => [s.name, s])) }) as never);
  box = document.body.appendChild(document.createElement('div'));
});
afterEach(() => { act(() => root?.unmount()); root = null; box.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); history.replaceState(null, '', location.pathname); });

describe('rules screen', () => {
  it('keeps the remembered state filter next to a typed search, and shows everything for a link', async () => {
    core = [rule('Domain', 'hit.example', 'P', NOW), rule('Domain', 'never.example')]; useSettings.setState({ ui: { 'rules.state': 'never' } } as never);
    await open('#/rules?q=example'); expect(shown()).toEqual(['never.example']);
    await open(href('rules', { q: 'example', all: '1' })); expect(shown()).toEqual(['hit.example', 'never.example']);
    const select = [...box.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'never'))!;
    await act(async () => { select.value = 'never'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(shown()).toEqual(['never.example']); expect(location.hash).toBe('#/rules?q=example');
  });
  it('closes the window of a rule when another one takes its position, not when its counters move', async () => {
    core = [rule('Domain', 'a.example'), rule('Domain', 'b.example')]; await open('#/rules');
    await click(box.querySelectorAll('.rul-row .rul-what')[1]!); const title = () => document.querySelector('dialog[open] h2')?.textContent; expect(title()).toBe('b.example');
    core = [core[0]!, rule('Domain', 'b.example', 'P', NOW, 7)]; await poll(); expect(title()).toBe('b.example'); expect(document.querySelector('dialog[open]')!.textContent).toContain('7');
    core = [rule('Domain', 'new.example'), ...core]; await poll(); expect(shown()).toHaveLength(3); expect(title()).toBeUndefined();
    core = core.slice(1); await poll(); expect(title()).toBeUndefined();
  });
  it('lets the last match grow older while the counters stand still', async () => {
    core = [rule('Domain', 'a.example', 'P', NOW - 5000)]; await open('#/rules'); const last = () => box.querySelector('.rul-list .rul-last')!.textContent; expect(last()).toMatch(/sec/);
    await poll(600_000); expect(last()).toMatch(/min/);
  });
  it('copies a line that YAML reads as one string', async () => {
    const copied: string[] = []; vi.stubGlobal('isSecureContext', true); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s: string) => { copied.push(s); } } });
    core = [rule('Domain', 'a.example', "It's: #1"), rule('Domain', 'b.example', 'Plain #1'), rule('Domain', 'c.example')]; await open('#/rules');
    for (const i of [0, 1, 2]) { await click(box.querySelectorAll('.rul-row .rul-what')[i]!); await click(button(/^Copy line$/)); }
    expect(copied).toEqual(["'DOMAIN,a.example,It''s: #1'", "'DOMAIN,b.example,Plain #1'", 'DOMAIN,c.example,P']);
  });
  it('says that no-resolve and src are not reported, where they matter', async () => {
    for (const r of [rule('IPCIDR', '1.1.1.0/24'), rule('RuleSet', 'x'), rule('AND', '((Domain,a) && (GeoIP,ru))')]) expect(hidesWords(r)).toBe(true);
    for (const r of [rule('Domain', 'a'), rule('SrcIPCIDR', '10.0.0.2/32'), rule('AND', '((Domain,a) && (Network,udp))')]) expect(hidesWords(r)).toBe(false);
    core = [rule('IPCIDR', '1.1.1.0/24'), rule('Domain', 'a.example')]; await open('#/rules');
    await click(box.querySelectorAll('.rul-row .rul-what')[0]!); expect(document.querySelector('dialog')!.textContent).toContain('no-resolve');
    await click(box.querySelectorAll('.rul-row .rul-what')[1]!); expect(document.querySelector('dialog')!.textContent).not.toContain('no-resolve');
  });
  it('links a set to its rules past the state filter and does not call an unlisted set unused', async () => {
    core = [rule('RuleSet', 'ads')]; sets = ['ads', 'dns-only'].map((name) => ({ name, type: 'Rule', behavior: 'Domain', vehicleType: 'HTTP', ruleCount: 1, updatedAt: new Date(NOW).toISOString() }) as never); await open('#/rules?tab=providers');
    expect(box.querySelector('.rul-setmeta a')!.getAttribute('href')).toBe('#/rules?q=RULE-SET%2Cads&all=1'); expect(box.textContent).toContain('may be used in sub-rules or DNS'); expect(words.unused[1]).not.toMatch(/not used/);
  });
});

describe('core screen', () => {
  const cfg = { mode: 'rule', tun: { enable: false }, 'mixed-port': 7890 } as unknown as Configs;
  beforeEach(() => { useSession.setState({ activeId: saveBackend({ name: 'a', url: 'http://a.test', secret: '' }), configs: cfg, status: 'online' }); vi.spyOn(api, 'configs').mockResolvedValue(cfg); });
  it('takes a refused secret after a restart for a core that is back', async () => {
    await open('#/core', CorePage); act(() => usePending.setState({ changes: { mode: { from: 'direct', to: 'rule' } } })); const epoch = useSession.getState().epoch;
    vi.spyOn(api, 'restart').mockResolvedValue(undefined as never); const version = vi.spyOn(api, 'version').mockRejectedValue(new ApiError('unauthorized', 'Unauthorized', 401));
    await click(button(/^Restart$/)); await act(async () => { useConfirm.getState().req!.resolve(true); await vi.advanceTimersByTimeAsync(70_000); });
    expect(version).toHaveBeenCalledOnce(); expect(usePending.getState().changes).toEqual({}); expect(useSession.getState()).toMatchObject({ status: 'online', epoch, configs: cfg }); expect(useToasts.getState().items.filter((x) => x.tone === 'bad')).toEqual([]); expect(button(/^Restart$/).disabled).toBe(false);
  });
  it('tells to edit existing keys and names what a pasted config does not change', async () => {
    await open('#/core', CorePage); await act(async () => { usePending.setState({ changes: { mode: { from: 'direct', to: 'rule' } } }); });
    expect(box.querySelector('.cfg-pending')!.textContent).toMatch(/edit the values.*only if that key is missing.*Inside tun, change only these lines/); expect(box.querySelector('.cfg-try')!.textContent).toContain('Ports and LAN access do not change this way.');
  });
});
