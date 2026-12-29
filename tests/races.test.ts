import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, type RequestOptions, setTransport } from '@/api/client';
import type { Configs, Proxy, ProxyProvider, Rule } from '@/api/types';
import { useConnections } from '@/stores/connections';
import { readJson, writeJson } from '@/lib/storage';
import { applyConfig, forgetReread, setConfig, usePending } from '@/stores/pending';
import { buildState, loadProxies, selectNode, updateAllProviders, updateProvider, useProxies } from '@/stores/proxies';
import { loadRules, setRulesDisabled, updateRuleProviders, useRules } from '@/stores/rules';
import { connect, useSession } from '@/stores/session';
import { startSync, syncNow, useSync } from '@/stores/sync';
import { useSettings } from '@/stores/settings';
import { useToasts } from '@/ui/toast';

let calls: { m: string; p: string; body: unknown }[] = [];
let reply: (m: string, p: string, body: unknown) => unknown = () => undefined;
const install = () => setTransport({ request: async <T,>(m: string, p: string, o?: RequestOptions) => { p = decodeURIComponent(p); calls.push({ m, p, body: o?.body }); return (await reply(m, p, o?.body)) as T; }, stream: () => () => {}, dispose: () => {} });
const later = <T = void>() => { let ok!: (v: T) => void; let no!: (e: unknown) => void; const p = new Promise<T>((a, b) => { ok = a; no = b; }); return { p, ok, no }; };
const tick = () => new Promise((r) => setTimeout(r, 5));
/** The link dropped and came back: a new epoch, the same core, no store reset. */
const relink = () => useSession.setState((s) => ({ epoch: s.epoch + 1 }));
const sel = (now: string) => ({ name: 'G', type: 'Selector', all: ['a', 'b'], now, history: [], extra: {} }) as unknown as Proxy;
const prov = (name: string) => ({ name, vehicleType: 'HTTP', proxies: [] }) as unknown as ProxyProvider;
const rule = (disabled: boolean) => ({ index: 0, type: 'Domain', payload: 'x', proxy: 'G', size: -1, extra: { disabled } }) as unknown as Rule;

beforeEach(() => { calls = []; reply = () => undefined; useToasts.setState({ items: [] }); install(); });

describe('changes to put back', () => {
  it('belong to the core they were made on', async () => {
    writeJson('pending.A', { ipv6: { from: false, to: true } }); writeJson('pending.B', { mode: { from: 'rule', to: 'global' } });
    useSession.setState({ activeId: 'A' }); expect(usePending.getState().changes).toEqual({ ipv6: { from: false, to: true } });
    useSession.setState({ activeId: 'B' });
    let core = { mode: 'global', tun: { enable: false } } as Configs; useSession.setState({ configs: core });
    reply = (m, _p, body) => { if (m === 'PATCH') core = { ...core, ...(body as object) }; return core; };
    await applyConfig({ mode: 'direct' });
    expect(readJson('pending.B', {})).toEqual({ mode: { from: 'rule', to: 'direct' } });
    expect(readJson('pending.A', {})).toEqual({ ipv6: { from: false, to: true } });
  });
  it('a tun patch carries the state the core has now, not the one on screen', async () => {
    useSession.setState({ activeId: 'T', configs: { tun: { enable: false, stack: 'gVisor' } } as Configs });
    let tun: object = { enable: true, stack: 'gVisor' };
    reply = (m, _p, body) => { if (m === 'PATCH') tun = { ...tun, ...(body as { tun: object }).tun }; return { tun }; };
    await applyConfig({ 'tun.stack': 'Mixed' });
    expect(calls.find((c) => c.m === 'PATCH')?.body).toEqual({ tun: { enable: true, stack: 'Mixed' } });
  });
  it('survive a re-read of the file when the core keeps them', () => {
    usePending.setState({ changes: { mode: { from: 'rule', to: 'global' }, 'mixed-port': { from: 1, to: 2 }, 'allow-lan': { from: false, to: true } } });
    forgetReread(); expect(Object.keys(usePending.getState().changes)).toEqual(['mixed-port', 'allow-lan']);
  });
  it('a switch of the core is not an error to show', async () => {
    useSession.setState({ configs: { mode: 'rule' } as Configs }); reply = () => { throw new ApiError('aborted', 'Aborted'); };
    expect(await setConfig({ ipv6: true })).toBe(false); expect(useToasts.getState().items).toEqual([]);
  });
});

describe('the link comes back in the middle of work', () => {
  it('a choice of node does not stay unconfirmed for ever', async () => {
    useProxies.setState({ ...useProxies.getInitialState(), ...buildState({ G: sel('a') }, []), loaded: true });
    useConnections.setState({ loaded: true, paused: false, stream: 'open' });
    const put = later(); reply = (m) => (m === 'PUT' ? put.p : { proxies: [sel('b')] });
    const done = selectNode('G', 'b'); await tick(); relink(); put.ok(); await done;
    expect(useProxies.getState().pending).toEqual({});
  });
  it('"update all" finishes for subscriptions', async () => {
    useProxies.setState({ ...useProxies.getInitialState(), providers: [prov('p'), prov('q'), prov('r')] });
    const put = later(); reply = (m) => (m === 'PUT' ? put.p : { proxies: {}, providers: {} });
    const done = updateAllProviders(); await tick(); relink(); put.ok(); expect(await done).toEqual({ ok: 3, failed: 0 });
    expect(useProxies.getState().updateProgress).toBeNull();
  });
  it('"update all" finishes for rule sets', async () => {
    const put = later(); reply = (m) => (m === 'PUT' ? put.p : { rules: [], providers: {} });
    const done = updateRuleProviders(['p', 'q', 'r']); await tick(); relink(); put.ok(); await done;
    expect(useRules.getState().updating).toBeNull(); expect(calls.filter((c) => c.m === 'PUT')).toHaveLength(3);
  });
  it('data is asked for again instead of waiting for the outdated answer', async () => {
    const old = later<unknown>(); let first = true;
    reply = (_m, p) => { if (p === '/proxies' && first) { first = false; return old.p; } return { proxies: { G: sel('b') }, providers: {} }; };
    useProxies.setState(useProxies.getInitialState()); const a = loadProxies(); relink(); const b = loadProxies(); await b; old.ok({ proxies: {} }); await a;
    expect(useProxies.getState().groups).toEqual(['G']);
    const oldRules = later<unknown>(); first = true; useRules.setState(useRules.getInitialState());
    reply = (_m, p) => { if (p === '/rules' && first) { first = false; return oldRules.p; } return { rules: [rule(false)], providers: {} }; };
    const c = loadRules(); relink(); const d = loadRules(); await tick(); oldRules.ok({ rules: [] }); await Promise.all([c, d]);
    expect(useRules.getState().rules).toHaveLength(1);
  });
});

describe('another core is chosen in the middle of work', () => {
  it('an update of subscriptions neither goes on nor reports success', async () => {
    useProxies.setState({ ...useProxies.getInitialState(), providers: [prov('p'), prov('q'), prov('r')] });
    const put = later(); reply = (m) => (m === 'PUT' ? put.p : { proxies: {}, providers: {} });
    const all = updateAllProviders(); await tick(); await connect(''); install(); put.no(new ApiError('aborted', 'Aborted'));
    expect(await all).toEqual({ ok: 0, failed: 0 }); expect(calls.filter((c) => c.p.endsWith('/r'))).toEqual([]);
    const one = later(); reply = (m) => (m === 'PUT' ? one.p : { proxies: {}, providers: {} });
    const u = updateProvider('p'); await tick(); await connect(''); install(); one.no(new ApiError('aborted', 'Aborted'));
    expect(await u).toBe(false); expect(useToasts.getState().items).toEqual([]);
  });
});

describe('overlapping requests', () => {
  it('a list asked for before a rule was switched off does not switch it back on screen', async () => {
    let off = false; let n = 0; const old = later<unknown>(); useRules.setState({ ...useRules.getInitialState(), loaded: true, rules: [{ ...rule(false), index: 0 }] });
    reply = (m, p) => { if (m === 'PATCH') { off = true; return undefined; } if (p === '/rules') return n++ ? { rules: [rule(off)] } : old.p; return { providers: {} }; };
    const poll = loadRules(); await setRulesDisabled(useRules.getState().rules, true); old.ok({ rules: [rule(false)] }); await poll;
    expect(useRules.getState().rules[0]!.extra?.disabled).toBe(true);
  });
  it('two syncs at once store the settings once, and leaving view-only sends what waited', async () => {
    let stored: unknown = null; useSession.setState({ activeId: 'S', status: 'online' }); startSync();
    reply = async (m, _p, body) => { await tick(); if (m === 'PUT') { stored = body; return undefined; } return stored; };
    useSettings.getState().set({ favorites: ['x'] }); await Promise.all([syncNow(), syncNow()]);
    expect(calls.filter((c) => c.m === 'PUT')).toHaveLength(1); expect(useSync.getState().state).toBe('ok');
    useSettings.getState().set({ viewOnly: true }); useSettings.getState().set({ favorites: ['x', 'y'] }); await syncNow(); expect(calls.filter((c) => c.m === 'PUT')).toHaveLength(1);
    useSettings.getState().set({ viewOnly: false }); await new Promise((r) => setTimeout(r, 60)); expect(calls.filter((c) => c.m === 'PUT')).toHaveLength(2);
  });
});
