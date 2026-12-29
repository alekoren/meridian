import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestOptions } from '@/api/client';

interface Copy { v: 1; at: number; data: Record<string, unknown> }
/** A browser that has already met the core. `onPut` runs while the answer to a write is on its way. */
async function browser(core: { v: Copy | null; puts: number; onPut?: () => void }) {
  localStorage.clear(); vi.resetModules();
  const client = await import('@/api/client'); const session = await import('@/stores/session'); const { useSettings } = await import('@/stores/settings'); const sync = await import('@/stores/sync');
  session.useSession.setState({ backends: [{ id: 'c', name: 'c', url: 'http://core.test', secret: '' }], activeId: 'c', status: 'online' });
  client.setTransport({ request: async <T,>(method: string, path: string, o?: RequestOptions) => {
    if (!path.startsWith('/storage')) return {} as T;
    if (method !== 'PUT') return structuredClone(core.v) as T;
    core.v = structuredClone(o!.body) as Copy; core.puts++; const f = core.onPut; core.onPut = undefined; f?.(); return undefined as T;
  }, stream: () => () => {}, dispose: () => {} });
  sync.startSync(); await sync.syncNow();
  return { get: () => useSettings.getState(), sync: sync.syncNow };
}
const start = (): { v: Copy; puts: number; onPut?: () => void } => ({ v: { v: 1, at: 1000, data: { deviceNames: { a: 'TV', b: 'Old phone' }, favorites: ['A', 'B'], testTimeout: 5000 } }, puts: 0 });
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
  });
  it('unsent edits left by 1.0.1 have no common version: everything is kept', async () => {
    const pc = await browser(core); pc.get().set({ sync: false }); pc.get().setDeviceName('d', 'New');
    const key = 'meridian:core.c'; const { was, ...old } = JSON.parse(localStorage.getItem(key)!) as { was: unknown }; expect(was).toBeTruthy(); localStorage.setItem(key, JSON.stringify(old));
    elsewhere({ deviceNames: { c: 'Tablet' } }); pc.get().set({ sync: true }); await pc.sync();
    expect(core.v.data.deviceNames).toEqual({ a: 'TV', b: 'Old phone', c: 'Tablet', d: 'New' });
  });
  it('an edit made during the write does not undo what was just merged', async () => {
    const pc = await browser(core); elsewhere({ deviceNames: { a: 'TV', c: 'Tablet' } });
    pc.get().setDeviceName('d', 'one'); core.onPut = () => pc.get().setDeviceName('e', 'two');
    await pc.sync(); await pc.sync();
    expect(core.v.data.deviceNames).toEqual({ a: 'TV', c: 'Tablet', d: 'one', e: 'two' }); expect(pc.get().deviceNames).toEqual(core.v.data.deviceNames);
  });
});
