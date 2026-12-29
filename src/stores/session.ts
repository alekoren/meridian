import { create } from 'zustand';
import { api, ApiError, type Backend, type ErrorKind, HttpTransport, reopenStreams, setTransport, streams } from '@/api/client';
import type { Configs, ConfigsPatch } from '@/api/types';
import { uid } from '@/lib/id';
import { readJson, removeKey, writeJson } from '@/lib/storage';
import { useSettings } from './settings';

/** idle = no backend chosen (show setup). lost = was online, now retrying. */
export type Status = 'idle' | 'connecting' | 'online' | 'lost' | 'failed';
interface Session {
  backends: Backend[];
  activeId: string | null;
  status: Status;
  error: { kind: ErrorKind; message: string } | null;
  version: string;
  configs: Configs | null;
  /** increases on every (re)connect: use as effect dependency to reload data */
  epoch: number;
  /** names of API features the running core rejected as unknown */
}
/** Only well-formed http(s) entries: the list may come from another version or be edited by hand. */
export const cleanBackends = (x: unknown): Backend[] => (Array.isArray(x) ? x : []).flatMap((b: Partial<Backend> | null) => {
  if (!b || typeof b.id !== 'string' || typeof b.url !== 'string' || !/^https?:\/\//i.test(b.url)) return [];
  return [{ id: b.id, url: b.url, name: typeof b.name === 'string' ? b.name : b.url, secret: typeof b.secret === 'string' ? b.secret : '' }];
});
const saved = readJson<{ backends?: Backend[]; activeId?: string | null }>('backends', {});
export const useSession = create<Session>()(() => ({
  backends: cleanBackends(saved?.backends),
  activeId: typeof saved?.activeId === 'string' ? saved.activeId : null, status: 'idle', error: null, version: '', configs: null, epoch: 0,
}));
const persist = () => { const { backends, activeId } = useSession.getState(); writeJson('backends', { backends: backends.filter((b) => !b.demo), activeId }); };
export const activeBackend = () => { const s = useSession.getState(); return s.backends.find((b) => b.id === s.activeId) ?? null; };

type Hook = () => void;
const onReset = new Set<Hook>();
const onOnline = new Set<Hook>();
/** Data stores register here: reset when the backend changes, start when it is reachable. */
export function registerStore(h: { reset: Hook; online: Hook }) { onReset.add(h.reset); onOnline.add(h.online); }

/** Accepts "192.168.1.1:9090", "http://host:9090/", "https://x/path". Throws on garbage. */
export function normalizeUrl(input: string): string {
  let s = input.trim();
  if (!s) throw new Error('empty');
  if (!/^[a-z]+:\/\//i.test(s)) s = `${typeof location !== 'undefined' && location.protocol === 'https:' && !/^(\d+\.|localhost|\[)/.test(s) ? 'https' : 'http'}://${s}`;
  const u = new URL(s);
  if (!/^https?:$/.test(u.protocol) || !u.hostname) throw new Error('protocol');
  return u.origin + u.pathname.replace(/\/+$/, '').replace(/\/ui$/, '');
}

async function makeTransport(b: Backend) {
  if (__DEMO__ && b.demo) { const { DemoTransport, demoNames } = await import('@/api/demo'); const st = useSettings.getState(); if (!Object.keys(st.deviceNames).length) st.set({ deviceNames: demoNames(st.lang === 'ru') }); void import('@/api/demo-history').then((h) => h.seedDemoHistory()); return new DemoTransport(); }
  return new HttpTransport(b);
}
/** One-off check for the setup form; does not touch the active session. */
export async function probe(b: Pick<Backend, 'url' | 'secret'>): Promise<string> {
  const t = new HttpTransport({ id: 'probe', name: '', ...b });
  try {
    const v = await t.request<{ version?: string }>('GET', '/version', { timeout: 6000 });
    if (typeof v?.version !== 'string') throw new ApiError('http', 'Not a Mihomo API response');
    return v.version;
  } finally { t.dispose(); }
}

/** Other builds of the core may leave the section out; screens rely on it. */
const whole = (c: Configs): Configs => ({ ...c, tun: { ...c?.tun, enable: !!c?.tun?.enable } });

let run = 0;
let retry: ReturnType<typeof setTimeout> | undefined;
let stopWatch: (() => void) | undefined;
export async function connect(id: string) {
  const me = ++run;
  clearTimeout(retry); stopWatch?.(); stopWatch = undefined;
  const b = useSession.getState().backends.find((x) => x.id === id);
  setTransport(null);
  onReset.forEach((f) => f());
  if (!b) { useSession.setState({ activeId: null, status: 'idle', error: null, version: '', configs: null }); persist(); return; }
  useSession.setState({ activeId: id, status: 'connecting', error: null, version: '', configs: null });
  persist();
  const t = await makeTransport(b);
  if (me !== run) { t.dispose(); return; }
  setTransport(t);
  await handshake(me, 0);
}
async function handshake(me: number, tries: number) {
  try {
    const v = await api.version();
    if (typeof v?.version !== 'string') throw new ApiError('http', 'Not a Mihomo API response');
    const configs = whole(await api.configs());
    if (me !== run) return;
    useSession.setState((s) => ({ status: 'online', error: null, version: v.version, configs, epoch: s.epoch + 1 }));
    watch(me);
    onOnline.forEach((f) => f());
  } catch (x) {
    if (me !== run) return;
    const err = x instanceof ApiError ? x : new ApiError('network', String(x));
    if (err.kind === 'aborted') return;
    const wasOnline = ['lost', 'online'].includes(useSession.getState().status);
    useSession.setState({ status: wasOnline ? 'lost' : 'failed', error: { kind: err.kind, message: err.message } });
    // A wrong secret or mixed content will not fix itself.
    if (err.kind !== 'unauthorized' && err.kind !== 'mixed') retry = setTimeout(() => void handshake(me, tries + 1), Math.min(15_000, 1500 * 1.5 ** tries));
  }
}
/** /traffic ticks every second: silence means the link or the core is gone. */
function watch(me: number) {
  stopWatch?.();
  let last = Date.now();
  let checking = false;
  let total = 0;
  let silent = 0;
  const off = watchTraffic((m) => {
    last = Date.now(); silent = 0;
    // Totals start again from zero only in a new process: a quick restart never looks like a lost link, but settings and rules are different now.
    const sum = (m.upTotal ?? 0) + (m.downTotal ?? 0); const again = sum < total; total = sum;
    if (again && me === run) { stopWatch?.(); stopWatch = undefined; void handshake(me, 0); }
  });
  const timer = setInterval(async () => {
    if (me !== run || checking || document.visibilityState === 'hidden' || Date.now() - last < 6000) return;
    checking = true;
    try { await api.version(); last = Date.now(); if (me === run && ++silent > 1) reopenStreams(); } catch { if (me === run) { stopWatch?.(); stopWatch = undefined; useSession.setState({ status: 'lost' }); void handshake(me, 0); } } finally { checking = false; }
  }, 2000);
  stopWatch = () => { off(); clearInterval(timer); };
}
type Tick = { up: number; down: number; upTotal?: number; downTotal?: number };
const tickers = new Set<(m: Tick) => void>();
/** Subscribe to the single shared /traffic stream. */
export function onTraffic(f: (m: Tick) => void) { tickers.add(f); return () => { tickers.delete(f); }; }
const watchTraffic = (alive: (m: Tick) => void) => streams.traffic((m) => { alive(m); tickers.forEach((f) => f(m)); });

export function saveBackend(b: Omit<Backend, 'id'> & { id?: string }): string {
  const id = b.id ?? uid();
  useSession.setState((s) => ({ backends: s.backends.some((x) => x.id === id) ? s.backends.map((x) => (x.id === id ? { ...x, ...b, id } : x)) : [...s.backends, { ...b, id }] }));
  persist();
  return id;
}
export function removeBackend(id: string) {
  const active = useSession.getState().activeId === id;
  useSession.setState((s) => ({ backends: s.backends.filter((b) => b.id !== id) }));
  persist();
  if (active) void connect('');
  // Names, pending changes and the recorder mark of a removed core are of no use to anyone.
  for (const k of ['core', 'pending', 'recorder']) removeKey(`${k}.${id}`);
}
/** Another tab added, changed or removed a core. The choice of the active one stays with each tab. */
export function adoptBackends(raw: string | null) {
  let list: Backend[]; try { list = cleanBackends((JSON.parse(raw ?? '{}') as { backends?: unknown }).backends); } catch { return; }
  const { backends, activeId } = useSession.getState(); const was = backends.find((b) => b.id === activeId); const now = list.find((b) => b.id === activeId);
  useSession.setState({ backends: [...backends.filter((b) => b.demo), ...list] });
  if (was && !was.demo && (was.url !== now?.url || was.secret !== now.secret)) void connect(now ? now.id : '');
}
if (typeof addEventListener === 'function') addEventListener('storage', (e) => { if (e.key === 'meridian:backends') adoptBackends(e.newValue); });
export const reconnect = () => { const id = useSession.getState().activeId; if (id) void connect(id); };
export async function refreshConfigs() { const configs = whole(await api.configs()); useSession.setState({ configs }); return configs; }
/** PATCH then re-read, because the core answers 204 even when a port fails to bind. */
export async function patchConfigs(p: ConfigsPatch) { await api.patchConfigs(p); return refreshConfigs(); }

/**
 * Startup: URL parameters (metacubexd / zashboard / yacd style: ?hostname=&port=&secret=&http(s)=1, before or after #)
 * win over the saved backend. After # only `hostname` names a core: `host` there is a filter of our own screens. A link with
 * just a secret means the page's own address. Otherwise try the page's own origin, which is right when the core serves /ui/.
 */
export function readUrlBackend(href: string): Omit<Backend, 'id'> | null {
  const u = new URL(href);
  const p = new URLSearchParams(u.search);
  const h = u.hash.indexOf('?');
  if (h >= 0) new URLSearchParams(u.hash.slice(h + 1)).forEach((v, k) => { if (!p.has(k) && k !== 'host' && k !== 'backend') p.set(k, v); });
  const host = p.get('hostname') ?? p.get('host') ?? p.get('backend');
  if (!host) return p.get('secret') && /^https?:$/.test(u.protocol) ? { name: u.host, url: u.origin, secret: p.get('secret')! } : null;
  const proto = p.has('https') || p.get('protocol') === 'https' ? 'https' : p.has('http') || p.get('protocol') === 'http' ? 'http' : u.protocol === 'https:' ? 'https' : 'http';
  const bare = host.replace(/^https?:\/\//, '');
  const full = bare.includes(':') && !bare.includes('.') && !bare.startsWith('[') && bare.split(':').length > 2 ? `[${bare}]` : bare;
  const port = p.get('port');
  const path = p.get('secondaryPath') ?? '';
  try {
    const url = normalizeUrl(`${/^https?:\/\//.test(host) ? host.split('://')[0] : proto}://${full}${port && !/:\d+$/.test(full) ? `:${port}` : ''}${path && !path.startsWith('/') ? '/' : ''}${path}`);
    return { name: p.get('label') || new URL(url).host, url, secret: p.get('secret') ?? p.get('token') ?? '' };
  } catch { return null; }
}
export async function boot() {
  if (__DEMO__) { const id = saveBackend({ id: 'demo', name: useSettings.getState().lang === 'ru' ? 'Демо' : 'Demo', url: 'demo', secret: '', demo: true }); await connect(id); return; }
  const fromUrl = readUrlBackend(location.href);
  if (fromUrl || /[?&](secret|token)=/.test(location.href)) {
    // never leave the secret in the address bar or history
    try { history.replaceState(null, '', location.pathname + location.hash.replace(/\?.*$/, '')); } catch { /* sandboxed */ }
  }
  if (fromUrl) {
    const known = useSession.getState().backends.find((b) => b.url === fromUrl.url);
    await connect(saveBackend({ ...fromUrl, id: known?.id, name: known?.name ?? fromUrl.name }));
    return;
  }
  const { activeId, backends } = useSession.getState();
  if (activeId && backends.some((b) => b.id === activeId)) { await connect(activeId); return; }
  if (backends[0]) { await connect(backends[0].id); return; }
  if (/^https?:$/.test(location.protocol)) {
    try { await probe({ url: location.origin, secret: '' }); await connect(saveBackend({ name: location.host, url: location.origin, secret: '' })); } catch { /* setup screen */ }
  }
}
