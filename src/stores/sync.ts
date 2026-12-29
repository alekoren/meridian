import { create } from 'zustand';
import { api, ApiError } from '@/api/client';
import { readJson, writeJson } from '@/lib/storage';
import { registerStore, useSession } from './session';
import { defaultSettings, sanitize, type Settings, useSettings } from './settings';

/**
 * Settings that describe the network rather than this screen. They are kept per core (home and dacha have different
 * devices behind the same addresses) and shared between browsers through the core's /storage.
 * Never put secrets here: anyone with the core's secret can read the storage.
 */
export const SHARED = ['deviceNames', 'favorites', 'testUrl', 'testTimeout', 'testConcurrency', 'latencyGood', 'latencyFair', 'overviewWidgets', 'overviewHidden'] as const satisfies (keyof Settings)[];
export type Shared = Pick<Settings, (typeof SHARED)[number]>;
export interface Remote { v: 1; at: number; data: Partial<Shared> }
const KEY = 'meridian.settings';
interface Local { at: number; /** `at` of the last version seen on the core */ base: number; data: Partial<Shared> }
type SyncState = 'off' | 'idle' | 'busy' | 'ok' | 'unsupported' | 'error';
export const useSync = create<{ state: SyncState; at: number }>()(() => ({ state: 'idle', at: 0 }));

export const pickShared = (s: Settings): Shared => Object.fromEntries(SHARED.map((k) => [k, s[k]])) as unknown as Shared;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function parseRemote(x: unknown): Remote | null {
  const r = x as Remote | null;
  if (!r || typeof r !== 'object' || typeof r.at !== 'number' || !r.data) return null;
  return typeof r.data === 'object' && !Array.isArray(r.data) ? { v: 1, at: r.at, data: clean(r.data) } : null;
}
/** Both sides changed since they last met: keep every name and favourite, prefer this browser for the rest. */
export function merge(local: Shared, remote: Partial<Shared>): Shared {
  return { ...remote, ...local, deviceNames: { ...remote.deviceNames, ...local.deviceNames }, favorites: [...new Set([...(remote.favorites ?? []), ...local.favorites])] };
}

let core = readJson<string>('sync.core', '');
let applying = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const clean = (d: unknown): Partial<Shared> => { try { const s = sanitize(d); return Object.fromEntries(SHARED.filter((k) => k in s).map((k) => [k, s[k]])); } catch { return {}; } };
const slot = (id: string) => `core.${id}`;
const local = (): Local => readJson<Local>(slot(core), { at: 0, base: 0, data: {} });
const save = (l: Partial<Local>) => writeJson(slot(core), { ...local(), ...l });
function put(data: Partial<Shared>) { applying = true; try { useSettings.getState().set(data); } finally { applying = false; } }

/** Another tab saved something. Taken over without writing back, otherwise two tabs would answer each other for ever. */
export function adopt(key: string | null, raw: string | null) {
  if (!raw || (key !== 'meridian:settings' && key !== `meridian:${slot(core)}`)) return;
  let patch: Partial<Settings>;
  try { const x = JSON.parse(raw) as { data?: unknown }; patch = sanitize(key === 'meridian:settings' ? x : x.data); } catch { return; }
  // The settings file of a tab with another core carries that core's names; `ui` would move this tab's screens under the user's hands.
  const mine = (k: string) => (SHARED as readonly string[]).includes(k) !== (key === 'meridian:settings') && k !== 'ui';
  const now = useSettings.getState(); const diff = Object.entries(patch).filter(([k, v]) => mine(k) && !same(v, now[k as keyof Settings]));
  if (!diff.length) return;
  applying = true; try { useSettings.setState(Object.fromEntries(diff)); } finally { applying = false; }
}

/** Swap in what belongs to the newly chosen core. */
function switchCore(id: string | null) {
  if (!id || id === core) return;
  clearTimeout(timer);
  // Not for a core that was just removed: its names would come back.
  if (core && useSession.getState().backends.some((b) => b.id === core)) save({ data: pickShared(useSettings.getState()) });
  const first = !core; core = id; writeJson('sync.core', id);
  const l = readJson<Local | null>(slot(id), null);
  if (l?.data) put(clean(l.data));
  else if (!first) put({ deviceNames: {}, favorites: [], overviewWidgets: defaultSettings.overviewWidgets, overviewHidden: defaultSettings.overviewHidden });
}
const on = () => useSettings.getState().sync && useSession.getState().status === 'online';
function fail(e: unknown) {
  const unsupported = e instanceof ApiError && (e.kind === 'unsupported' || e.status === 404);
  useSync.setState({ state: unsupported ? 'unsupported' : 'error' });
}
async function sync() {
  if (!on() || !core) return;
  const id = core;
  useSync.setState({ state: 'busy' });
  try {
    const remote = parseRemote(await api.storageGet<unknown>(KEY));
    if (id !== core) return;
    const l = local(); const mine = pickShared(useSettings.getState()); const dirty = l.at > l.base;
    if (remote && !dirty) { if (!same({ ...mine, ...remote.data }, mine)) put(remote.data); save({ at: remote.at, base: remote.at, data: pickShared(useSettings.getState()) }); }
    else if (dirty || !remote) {
      const untouched = !remote && !dirty && same(mine, pickShared(defaultSettings));
      if (!untouched && !useSettings.getState().viewOnly) {
        const data = remote && remote.at !== l.base ? merge(mine, remote.data) : mine;
        const at = Date.now();
        await api.storagePut(KEY, { v: 1, at, data } satisfies Remote);
        // The core answers 204 even when it stores nothing, so read back.
        const back = parseRemote(await api.storageGet<unknown>(KEY));
        if (id !== core) return;
        if (back?.at !== at) throw new Error('not stored');
        // Edits made while the request was in flight stay dirty and go out next.
        const now = pickShared(useSettings.getState()); const raced = !same(now, mine);
        if (!raced) put(data);
        save({ base: at, at: raced ? at + 1 : at, data: raced ? now : data });
        if (raced) schedule();
      }
    }
    useSync.setState({ state: 'ok', at: Date.now() });
  } catch (e) { if (id === core) fail(e); }
}
let going: { core: string; p: Promise<void> } | null = null;
/** One at a time: two overlapping runs would each find the other's version when they read back. */
export function syncNow(): Promise<void> {
  if (going?.core === core) return going.p;
  const mine = { core, p: sync().finally(() => { if (going === mine) going = null; }) };
  going = mine; return mine.p;
}
/** cache.db lives on router flash: collect edits for a few seconds. */
function schedule() { clearTimeout(timer); timer = setTimeout(() => void syncNow(), 4000); }

export function startSync() {
  // The settings file may have been written last by a tab with another core.
  const own = core ? readJson<Local | null>(slot(core), null) : null; if (own?.data) put(clean(own.data));
  addEventListener('storage', (e) => adopt(e.key, e.newValue));
  switchCore(useSession.getState().activeId);
  useSession.subscribe((s, p) => { if (s.activeId !== p.activeId) switchCore(s.activeId); });
  useSettings.subscribe((s, p) => {
    if (s.sync !== p.sync) { useSync.setState({ state: s.sync ? 'idle' : 'off' }); if (s.sync) void syncNow(); }
    if (p.viewOnly && !s.viewOnly) void syncNow(); // what was edited meanwhile
    if (applying || SHARED.every((k) => s[k] === p[k])) return;
    save({ at: Math.max(Date.now(), local().base + 1), data: pickShared(s) });
    if (s.sync) schedule();
  });
  registerStore({ reset: () => { clearTimeout(timer); useSync.setState({ state: useSettings.getState().sync ? 'idle' : 'off', at: 0 }); }, online: () => void syncNow() });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void syncNow(); });
}
