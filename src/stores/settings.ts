import { create } from 'zustand';
import type { Lang } from '@/i18n';
import { setReadOnly } from '@/api/client';
import { readJson, writeJson } from '@/lib/storage';

export interface Settings {
  lang: Lang;
  theme: 'system' | 'light' | 'dark';
  oled: boolean;
  accent: 'ink' | 'pine' | 'rust' | 'plum' | 'graphite';
  motion: boolean;
  /** latency test */
  testUrl: string;
  testTimeout: number;
  testConcurrency: number;
  latencyGood: number;
  latencyFair: number;
  /** proxies screen */
  proxySort: 'config' | 'latency' | 'name';
  proxyDensity: 'comfortable' | 'compact';
  hideDead: boolean;
  showHiddenGroups: boolean;
  /** close connections that used the old node after switching */
  closeOnSwitch: boolean;
  /** connections */
  closedLimit: number;
  /** logs */
  logLimit: number;
  /** record hourly traffic totals to IndexedDB while the panel is open */
  recordHistory: boolean;
  historyDays: number;
  /** ip -> human name */
  deviceNames: Record<string, string>;
  /** favourite nodes and groups, pinned to the top */
  favorites: string[];
  /** ids of overview widgets in order; empty = default order */
  overviewWidgets: string[];
  overviewHidden: string[];
  /** drop heavy streams a minute after the tab is hidden (battery, router CPU); history has a gap meanwhile */
  pauseHidden: boolean;
  /** hide every control that changes the core; protects from stray taps, not a security feature */
  viewOnly: boolean;
  /** share device names, favourites and test settings between browsers through the core's /storage */
  sync: boolean;
  /** free-form per-feature UI state (collapsed groups, column sets, etc.) */
  ui: Record<string, unknown>;
}

export const defaultSettings: Settings = {
  lang: typeof navigator !== 'undefined' && navigator.language && !/^(ru|be|uk|kk)/i.test(navigator.language) ? 'en' : 'ru',
  theme: 'system', oled: false, accent: 'ink', motion: true,
  testUrl: 'https://www.gstatic.com/generate_204', testTimeout: 5000, testConcurrency: 5, latencyGood: 200, latencyFair: 500,
  proxySort: 'config', proxyDensity: 'comfortable', hideDead: false, showHiddenGroups: false,
  closeOnSwitch: false, closedLimit: 500, logLimit: 2000, recordHistory: true, historyDays: 30,
  deviceNames: {}, favorites: [], overviewWidgets: [], overviewHidden: [],
  pauseHidden: typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches, viewOnly: false, sync: true, ui: {},
};

/**
 * Settings that describe the network rather than this screen. They are kept per core (home and dacha have different
 * devices behind the same addresses) and shared between browsers through the core's /storage.
 * Never put secrets here: anyone with the core's secret can read the storage.
 */
export const SHARED = ['deviceNames', 'favorites', 'testUrl', 'testTimeout', 'testConcurrency', 'latencyGood', 'latencyFair', 'overviewWidgets', 'overviewHidden'] as const satisfies (keyof Settings)[];
export type Shared = Pick<Settings, (typeof SHARED)[number]>;
export const pickShared = (s: Settings): Shared => Object.fromEntries(SHARED.map((k) => [k, s[k]])) as unknown as Shared;

interface Store extends Settings {
  set: (patch: Partial<Settings>) => void;
  setUi: (key: string, value: unknown) => void;
  toggleFavorite: (name: string) => void;
  setDeviceName: (ip: string, name: string) => void;
  exportSettings: () => string;
  /** Throws on malformed input; unknown keys and wrong types are ignored. True: view-only is on, so the shared settings of the file were left out. */
  importSettings: (json: string) => boolean;
  resetSettings: () => void;
}

/** A browser opens six connections to one address at most. Waiting tests must leave one for the user's own actions. */
export const MAX_TESTS = 5;
const KEY = 'settings';
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Names come from other browsers and imported files. */
const cleanNames = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).flatMap(([ip, n]) => (typeof n === 'string' && n.trim() ? [[ip, n.trim().slice(0, 80)]] : [])));
export function sanitize(input: unknown): Partial<Settings> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('settings: object expected');
  const out: Record<string, unknown> = {};
  for (const [k, def] of Object.entries(defaultSettings)) {
    const v = (input as Record<string, unknown>)[k];
    if (v === undefined || v === null || typeof v !== typeof def || Array.isArray(v) !== Array.isArray(def)) continue;
    if (Array.isArray(v) && !v.every((x) => typeof x === 'string')) continue;
    out[k] = v;
  }
  const oneOf = (k: string, allowed: string[]) => { if (k in out && !allowed.includes(out[k] as string)) delete out[k]; };
  oneOf('lang', ['ru', 'en']); oneOf('theme', ['system', 'light', 'dark']); oneOf('accent', ['ink', 'pine', 'rust', 'plum', 'graphite']);
  oneOf('proxySort', ['config', 'latency', 'name']); oneOf('proxyDensity', ['comfortable', 'compact']);
  const clamp = (k: string, lo: number, hi: number) => { if (k in out) out[k] = Math.min(hi, Math.max(lo, Number(out[k]) || lo)); };
  clamp('testTimeout', 500, 30000); clamp('testConcurrency', 1, MAX_TESTS); clamp('latencyGood', 10, 5000); clamp('latencyFair', 20, 10000);
  clamp('closedLimit', 0, 5000); clamp('logLimit', 100, 20000); clamp('historyDays', 1, 365);
  if ('deviceNames' in out) out.deviceNames = cleanNames(out.deviceNames as Record<string, unknown>);
  if ('testUrl' in out && !/^https?:\/\//.test(out.testUrl as string)) delete out.testUrl;
  return out as Partial<Settings>;
}
function pick(s: Settings): Settings {
  return Object.fromEntries(Object.keys(defaultSettings).map((k) => [k, s[k as keyof Settings]])) as unknown as Settings;
}
const stored = (): Partial<Settings> => { try { return sanitize(readJson(KEY, {})); } catch { return {}; } };

export const useSettings = create<Store>()((set, get) => {
  // Only what changed is written over the stored copy: another tab may have saved something else meanwhile.
  const commit = (patch: Partial<Settings>, saved = patch) => { set(patch); writeJson(KEY, pick({ ...get(), ...stored(), ...saved })); };
  return {
    ...defaultSettings, ...stored(),
    set: (patch) => commit(patch),
    setUi: (key, value) => commit({ ui: { ...get().ui, [key]: value } }, { ui: { ...stored().ui, [key]: value } }),
    toggleFavorite: (name) => { const f = get().favorites; commit({ favorites: f.includes(name) ? f.filter((x) => x !== name) : [...f, name] }); },
    setDeviceName: (ip, name) => { const d = { ...get().deviceNames }; if (name.trim()) d[ip] = name.trim(); else delete d[ip]; commit({ deviceNames: d }); },
    exportSettings: () => JSON.stringify({ app: 'meridian', version: 1, settings: pick(get()) }, null, 2),
    importSettings: (json) => {
      const p = JSON.parse(json) as { settings?: unknown }; const f = sanitize(p.settings ?? p); const now = get();
      delete f.viewOnly; // belongs to the device, not to the file
      const skip = now.viewOnly && (now.sync || !!f.sync) && SHARED.some((k) => k in f);
      if (skip) for (const k of SHARED) delete f[k];
      commit(f); return skip;
    },
    // Permissions and history are not appearance: a shorter retention would delete records at the next start. In view-only
    // the shared settings stay too, otherwise they would be erased in every browser once it is switched off.
    resetSettings: () => { const s = get(); const { viewOnly, sync, recordHistory, historyDays } = s; commit({ ...defaultSettings, viewOnly, sync, recordHistory, historyDays, ...(viewOnly && sync && pickShared(s)) }); },
  };
});
/** A stored value of another shape (edited file, older version) must not reach a screen that expects the shape of `fallback`. */
export function fits(v: unknown, fallback: unknown): boolean {
  if (Array.isArray(fallback) || fallback === null) return Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (plain(fallback)) return plain(v) && Object.values(v).every((x) => (typeof x === 'number' && Number.isFinite(x)) || (plain(x) && Object.values(x).every((y) => typeof y !== 'object')));
  return typeof v === typeof fallback;
}
/** A saved value if it can be trusted, otherwise the fallback. */
export const trusted = <T,>(v: unknown, fallback: T, allowed?: readonly T[]): T => fits(v, fallback) && (!allowed || allowed.includes(v as T)) ? (v as T) : fallback;
/** Persisted per-feature UI state: `const [cols, setCols] = useUi('conn.cols', DEFAULT)`. Pass `allowed` when the value is one of a fixed set. */
export function useUi<T>(key: string, fallback: T, allowed?: readonly T[]): [T, (v: T) => void] {
  const v = useSettings((s) => s.ui[key]);
  return [trusted(v, fallback, allowed), (next) => useSettings.getState().setUi(key, next)];
}
setReadOnly(() => useSettings.getState().viewOnly);
