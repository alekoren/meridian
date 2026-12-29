import { describe, expect, it } from 'vitest';
import type { Configs } from '@/api/types';
import { buildPatch, toYaml } from '@/stores/pending';

describe('config patches', () => {
  const cfg = { tun: { enable: true } } as Configs;
  it('never sends tun without enable', () => {
    expect(buildPatch(cfg, { 'tun.stack': 'Mixed' })).toEqual({ tun: { enable: true, stack: 'Mixed' } });
    expect(buildPatch(cfg, { 'tun.enable': false })).toEqual({ tun: { enable: false } });
    expect(buildPatch(cfg, { mode: 'rule' })).toEqual({ mode: 'rule' });
  });
  it('writes YAML that keeps "off" a string', () => {
    expect(toYaml({ 'find-process-mode': { from: 'strict', to: 'off' }, 'mixed-port': { from: 0, to: 7890 }, 'bind-address': { from: '', to: '*' }, 'tun.enable': { from: true, to: false } })).toBe('find-process-mode: "off"\nmixed-port: 7890\nbind-address: "*"\ntun:\n  enable: false\n');
  });
});
import { reconcile } from '@/stores/pending';
describe('reconcile', () => {
  it('drops changes the core forgot after a restart', () => {
    const cfg = { mode: 'rule', ipv6: true } as Configs;
    expect(reconcile({ mode: { from: 'rule', to: 'direct' }, ipv6: { from: false, to: true } }, cfg)).toEqual({ ipv6: { from: false, to: true } });
  });
});

describe('put back', () => {
  it('does not record the undo itself as a new change', async () => {
    const { applyConfig, reconcilePending, usePending } = await import('@/stores/pending'); const { useSession } = await import('@/stores/session'); const { setTransport } = await import('@/api/client');
    let core = { mode: 'global' } as Configs;
    setTransport({ request: async (method: string, _p: string, o?: { body?: unknown }) => { if (method === 'PATCH') core = { ...core, ...(o!.body as object) }; return core as never; }, stream: () => () => {}, dispose: () => {} });
    useSession.setState({ configs: core }); usePending.setState({ changes: { mode: { from: 'rule', to: 'global' } } });
    // The screen does this as soon as the new config is in the store.
    const off = useSession.subscribe((s, p) => { if (s.configs && s.configs !== p.configs) reconcilePending(s.configs); });
    expect(await applyConfig({ mode: 'rule' })).toEqual([]); off(); setTransport(null);
    expect(usePending.getState().changes).toEqual({});
  });
});
