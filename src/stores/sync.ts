import { create } from 'zustand';
import { api, ApiError } from '@/api/client';
import { readJson, writeJson } from '@/lib/storage';
import { registerStore, useSession } from './session';
import { defaultSettings, pickShared, sanitize, SHARED, type Settings, type Shared, useSettings } from './settings';

export interface Remote { v: 1; at: number; data: Partial<Shared> }
const KEY = 'meridian.settings';
interface Local { at: number; /** `at` of the last version seen on the core */ base: number; data: Partial<Shared>; /** what both sides had before the first edit that is not sent yet */ was?: Partial<Shared>; /** what this browser had when it last wrote without a confirmation: the core may or may not have it */ sent?: Partial<Shared> }
type SyncState = 'off' | 'idle' | 'busy' | 'ok' | 'unsupported' | 'error';
export const useSync = create<{ state: SyncState; at: number }>()(() => ({ state: 'idle', at: 0 }));

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function parseRemote(x: unknown): Remote | null {
  const r = x as Remote | null;
  if (!r || typeof r !== 'object' || typeof r.at !== 'number' || !r.data) return null;
  return typeof r.data === 'object' && !Array.isArray(r.data) ? { v: 1, at: r.at, data: clean(r.data) } : null;
}
/**
 * Both sides changed since they last met. With `was`, their last common version, only what changed here is applied to the
 * other side, so deletions stay deleted. Without it every name and favourite is kept. On a real conflict this browser wins.
 * After an unconfirmed write a value counts as unchanged only if it equals both `was` and `sent`: undoing that write is a change.
 */
export function merge(local: Shared, remote: Partial<Shared>, was?: Partial<Shared>, sent = was): Shared {
  if (!was) return { ...remote, ...local, deviceNames: { ...remote.deviceNames, ...local.deviceNames }, favorites: [...new Set([...(remote.favorites ?? []), ...local.favorites])] };
  const sentNames = new Map(Object.entries(sent?.deviceNames ?? {})); const sentFav = sent?.favorites ?? [];
  const theirs = Object.fromEntries(SHARED.map((k) => [k, k in remote && same(local[k], was[k]) && same(local[k], (sent ?? was)[k]) ? remote[k] : local[k]])) as unknown as Shared;
  const mine = new Map(Object.entries(local.deviceNames)); const old = new Map(Object.entries(was.deviceNames ?? {})); const names = new Map(Object.entries(remote.deviceNames ?? local.deviceNames));
  for (const ip of new Set([...mine.keys(), ...old.keys(), ...sentNames.keys()])) { const n = mine.get(ip); if (n === old.get(ip) && n === sentNames.get(ip)) continue; if (n === undefined) names.delete(ip); else names.set(ip, n); }
  const fav = was.favorites ?? [];
  return { ...theirs, deviceNames: Object.fromEntries(names), favorites: [...new Set([...(remote.favorites ?? local.favorites).filter((x) => local.favorites.includes(x) || !(fav.includes(x) || sentFav.includes(x))), ...local.favorites.filter((x) => !(fav.includes(x) && sentFav.includes(x)))])] };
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
    if (remote && !dirty) { if (!same({ ...mine, ...remote.data }, mine)) put(remote.data); save({ at: remote.at, base: remote.at, data: pickShared(useSettings.getState()), sent: undefined }); }
    else if (dirty || !remote) {
      const untouched = !remote && !dirty && same(mine, pickShared(defaultSettings));
      if (!untouched && !useSettings.getState().viewOnly) {
        const data = remote && remote.at !== l.base ? merge(mine, remote.data, l.was && clean(l.was), l.sent && clean(l.sent)) : mine;
        const at = Date.now();
        save({ sent: mine });
        await api.storagePut(KEY, { v: 1, at, data } satisfies Remote);
        // The core answers 204 even when it stores nothing, so read back.
        const back = parseRemote(await api.storageGet<unknown>(KEY));
        if (id !== core) return;
        if (back?.at !== at) throw new Error('not stored');
        // Edits made while the request was in flight stay dirty and go out next.
        const now = pickShared(useSettings.getState()); const raced = !same(now, mine);
        const next = raced ? merge(now, data, mine) : data; put(next);
        save({ base: at, at: raced ? at + 1 : at, data: next, was: data, sent: undefined });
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
    const l = local(); save({ at: Math.max(Date.now(), l.base + 1), data: pickShared(s), ...(l.base && l.at <= l.base ? { was: l.data } : {}) });
    if (s.sync) schedule();
  });
  registerStore({ reset: () => { clearTimeout(timer); useSync.setState({ state: useSettings.getState().sync ? 'idle' : 'off', at: 0 }); }, online: () => void syncNow() });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void syncNow(); });
}
