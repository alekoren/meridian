import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestOptions } from '@/api/client';

interface Copy { v: 1; at: number; data: Record<string, unknown> }
/** A browser that has already met the core. `onPut` runs while the answer to a write is on its way. */
async function browser(core: { v: Copy | null; puts: number; onPut?: () => void; blind?: boolean }, saved?: object) {
  localStorage.clear(); if (saved) localStorage.setItem('meridian:settings', JSON.stringify(saved)); vi.resetModules();
  const client = await import('@/api/client'); const session = await import('@/stores/session'); const { useSettings } = await import('@/stores/settings'); const sync = await import('@/stores/sync');
  session.useSession.setState({ backends: [{ id: 'c', name: 'c', url: 'http://core.test', secret: '' }], activeId: 'c', status: 'online' });
  client.setTransport({ request: async <T,>(method: string, path: string, o?: RequestOptions) => {
    if (!path.startsWith('/storage')) return {} as T;
    if (method !== 'PUT' && core.blind) { core.blind = false; throw new Error('link lost'); }
    if (method !== 'PUT') return structuredClone(core.v) as T;
    core.v = structuredClone(o!.body) as Copy; core.puts++; const f = core.onPut; core.onPut = undefined; f?.(); return undefined as T;
  }, stream: () => () => {}, dispose: () => {} });
  sync.startSync(); await sync.syncNow();
  return { get: () => useSettings.getState(), sync: sync.syncNow };
}
const start = (): { v: Copy; puts: number; onPut?: () => void; blind?: boolean } => ({ v: { v: 1, at: 1000, data: { deviceNames: { a: 'TV', b: 'Old phone' }, favorites: ['A', 'B'], testTimeout: 5000 } }, puts: 0 });
type Core = ReturnType<typeof start>;
let core: Core; beforeEach(() => { core = start(); });
const elsewhere = (data: Record<string, unknown>) => { core.v = { v: 1, at: core.v.at + 1000, data: { ...core.v.data, ...data } }; };

describe('two browsers', () => {
  it('a deletion here stays deleted when the other browser changed something else', async () => {
    const pc = await browser(core); elsewhere({ testTimeout: 9000 });
    pc.get().toggleFavorite('A'); pc.get().setDeviceName('b', ''); await pc.sync();
    expect(core.v.data).toMatchObject({ deviceNames: { a: 'TV' }, favorites: ['B'], testTimeout: 9000 }); expect(pc.get().favorites).toEqual(['B']);
  });
  it('an unrelated edit here keeps what the other browser renamed, added and deleted', async () => {
    const pc = await browser(core); elsewhere({ deviceNames: { a: 'Living room TV', c: 'Tablet' }, favorites: ['B', 'D'] });
    pc.get().toggleFavorite('C'); await pc.sync();
    expect(core.v.data).toMatchObject({ deviceNames: { a: 'Living room TV', c: 'Tablet' }, favorites: ['B', 'D', 'C'] });
  });
  it('the same name edited on both sides: this browser wins', async () => {
    const pc = await browser(core); elsewhere({ deviceNames: { a: 'Theirs', b: 'Old phone' } });
    pc.get().setDeviceName('a', 'Mine'); await pc.sync(); expect(core.v.data.deviceNames).toEqual({ a: 'Mine', b: 'Old phone' });
  });
  it('several edits before one sync are compared with the last common version', async () => {
    const pc = await browser(core); elsewhere({ favorites: ['A', 'B', 'D'] });
    pc.get().setDeviceName('b', ''); pc.get().toggleFavorite('A'); await pc.sync();
    expect(core.v.data).toMatchObject({ deviceNames: { a: 'TV' }, favorites: ['B', 'D'] });
  });
  it('an incomplete copy on the core does not erase names here', async () => {
    const pc = await browser(core); core.v = { v: 1, at: 2000, data: { testTimeout: 9000 } };
    pc.get().toggleFavorite('C'); await pc.sync(); expect(core.v.data).toMatchObject({ deviceNames: { a: 'TV', b: 'Old phone' }, favorites: ['A', 'B', 'C'], testTimeout: 9000 });
    expect(pc.get().testUrl).toMatch(/^https/);
  });
  it('unsent edits left by 1.0.1 have no common version: everything is kept', async () => {
    const pc = await browser(core); pc.get().set({ sync: false }); pc.get().setDeviceName('d', 'New');
    const key = 'meridian:core.c'; const { was, ...old } = JSON.parse(localStorage.getItem(key)!) as { was: unknown }; expect(was).toBeTruthy(); localStorage.setItem(key, JSON.stringify(old));
    elsewhere({ deviceNames: { c: 'Tablet' } }); pc.get().set({ sync: true }); await pc.sync();
    expect(core.v.data.deviceNames).toEqual({ a: 'TV', b: 'Old phone', c: 'Tablet', d: 'New' });
  });
  it.each([false, true])('undoing an edit whose write was stored but not confirmed is a change (another browser wrote since: %s)', async (later) => {
    const pc = await browser(core); elsewhere({ deviceNames: { a: 'TV', b: 'Tablet renamed' } });
    pc.get().setDeviceName('a', 'Oops'); pc.get().setDeviceName('n', 'Oops too'); pc.get().toggleFavorite('A'); pc.get().toggleFavorite('Z'); pc.get().set({ testTimeout: 9000 });
    core.onPut = () => { core.blind = true; }; await pc.sync(); expect(core.v.data).toMatchObject({ deviceNames: { a: 'Oops' }, testTimeout: 9000 });
    pc.get().setDeviceName('a', 'TV'); pc.get().setDeviceName('n', ''); pc.get().toggleFavorite('A'); pc.get().toggleFavorite('Z'); pc.get().set({ testTimeout: 5000 });
    if (later) elsewhere({ deviceNames: { ...core.v.data.deviceNames as object, c: 'Tablet' } });
    await pc.sync(); expect(core.v.data).toMatchObject({ deviceNames: { a: 'TV', b: 'Tablet renamed', ...(later && { c: 'Tablet' }) }, testTimeout: 5000 }); expect(core.v.data.deviceNames).not.toHaveProperty('n'); expect([...core.v.data.favorites as string[]].sort()).toEqual(['A', 'B']);
  });
  it('an unconfirmed first write is forgotten once the copy on the core is taken over', async () => {
    core.v = null as never; core.onPut = () => { core.blind = true; };
    const pc = await browser(core, { deviceNames: { a: 'TV' } }); expect(core.puts).toBe(1);
    elsewhere({ deviceNames: { a: 'TV', c: 'Tablet' } }); await pc.sync(); expect(pc.get().deviceNames).toEqual({ a: 'TV', c: 'Tablet' });
    elsewhere({ deviceNames: { a: 'TV', c: 'Renamed' } }); pc.get().setDeviceName('d', 'Printer'); await pc.sync();
    expect(core.v.data.deviceNames).toEqual({ a: 'TV', c: 'Renamed', d: 'Printer' });
  });
  it('an edit made during the write does not undo what was just merged', async () => {
    const pc = await browser(core); elsewhere({ deviceNames: { a: 'TV', c: 'Tablet' } });
    pc.get().setDeviceName('d', 'one'); core.onPut = () => pc.get().setDeviceName('e', 'two');
    await pc.sync(); await pc.sync();
    expect(core.v.data.deviceNames).toEqual({ a: 'TV', c: 'Tablet', d: 'one', e: 'two' }); expect(pc.get().deviceNames).toEqual(core.v.data.deviceNames);
  });
});

describe('reset', () => {
  it('keeps permissions and history, resets the shared settings everywhere', async () => {
    const pc = await browser(core); pc.get().set({ theme: 'dark', historyDays: 365, recordHistory: false }); elsewhere({ deviceNames: { a: 'TV', b: 'Old phone', c: 'New' } });
    pc.get().resetSettings(); await pc.sync();
    expect(pc.get()).toMatchObject({ theme: 'system', historyDays: 365, recordHistory: false, sync: true, viewOnly: false });
    expect(core.v.data).toMatchObject({ deviceNames: { c: 'New' }, favorites: [] }); // what this browser never showed was not meant
  });
  it('view-only stays on and nothing reaches the core, not even later', async () => {
    const pc = await browser(core); pc.get().set({ viewOnly: true, theme: 'dark' }); pc.get().resetSettings(); await pc.sync();
    expect(pc.get()).toMatchObject({ viewOnly: true, theme: 'system', deviceNames: { a: 'TV', b: 'Old phone' }, favorites: ['A', 'B'] });
    pc.get().set({ viewOnly: false }); await pc.sync(); expect(core.v.data).toMatchObject({ deviceNames: { a: 'TV', b: 'Old phone' }, favorites: ['A', 'B'] }); expect(core.puts).toBe(0);
  });
  it('sharing that was off stays off', async () => {
    const pc = await browser(core); pc.get().set({ sync: false }); pc.get().resetSettings(); await pc.sync();
    expect(pc.get()).toMatchObject({ sync: false, deviceNames: {} }); expect(core.puts).toBe(0);
  });
});

describe('settings file', () => {
  const file = (settings: object) => JSON.stringify({ app: 'meridian', version: 1, settings });
  it('in view-only the shared settings of the file are left out', async () => {
    const pc = await browser(core); pc.get().set({ viewOnly: true });
    expect(pc.get().importSettings(file({ viewOnly: false, theme: 'dark', deviceNames: {}, favorites: ['Z'] }))).toBe(true); await pc.sync();
    expect(pc.get()).toMatchObject({ viewOnly: true, theme: 'dark', favorites: ['A', 'B'] });
    pc.get().set({ viewOnly: false }); await pc.sync(); expect(core.puts).toBe(0);
  });
  it('a file that turns sharing on is treated the same', async () => {
    const pc = await browser(core); pc.get().set({ viewOnly: true, sync: false });
    expect(pc.get().importSettings(file({ sync: true, deviceNames: {} }))).toBe(true); await pc.sync();
    expect(pc.get()).toMatchObject({ sync: true, deviceNames: { a: 'TV', b: 'Old phone' } }); expect(core.puts).toBe(0);
  });
  it('view-only in the file is ignored both ways; an ordinary browser takes the rest', async () => {
    const pc = await browser(core); expect(pc.get().importSettings(file({ viewOnly: true, deviceNames: { x: 'File' } }))).toBe(false); await pc.sync();
    expect(pc.get().viewOnly).toBe(false); expect(core.v.data.deviceNames).toEqual({ x: 'File' });
  });
});

it('at most five tests at once: saved, synced and imported values', async () => {
  core.v.data.testConcurrency = 64; const pc = await browser(core); expect(pc.get().testConcurrency).toBe(5);
  pc.get().importSettings(JSON.stringify({ settings: { testConcurrency: 12 } })); expect(pc.get().testConcurrency).toBe(5);
  localStorage.setItem('meridian:settings', JSON.stringify({ testConcurrency: 8 })); vi.resetModules();
  const s = await import('@/stores/settings'); expect(s.useSettings.getState().testConcurrency).toBe(5); expect(s.defaultSettings.testConcurrency).toBe(5);
});
it('two tabs on a full storage: a released recorder mark can be taken again', async () => {
  localStorage.clear(); vi.resetModules();
  const { useSession } = await import('@/stores/session'); const { useSettings } = await import('@/stores/settings'); const { recordDeltas } = await import('@/stores/history');
  useSession.setState({ activeId: 'c' }); const mark = () => localStorage.getItem('meridian:recorder.c')!;
  recordDeltas([], Date.now()); const held = mark(); expect((JSON.parse(held) as { id: string }).id).toBeTruthy();
  useSettings.setState({ recordHistory: false }); expect((JSON.parse(mark()) as { id: string }).id).toBe(''); expect(mark().length).toBe(held.length);
});
