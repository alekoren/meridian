import { create } from 'zustand';
import { api, ApiError, streams } from '@/api/client';
import type { Connection, DelayHistory, Proxy, ProxyGroup, ProxyProvider } from '@/api/types';
import { defineMessages, getM, plural } from '@/i18n';
import { dict } from '@/lib/id';
import { confirm, dismissToast, toast, useToasts } from '@/ui/toast';
import { useConnections } from './connections';
import { registerStore, useSession } from './session';
import { useSettings } from './settings';

export const isGroup = (p: Proxy | undefined): p is ProxyGroup => !!p && 'all' in p && Array.isArray(p.all);
export const nowOf = (p: Proxy | undefined): string => (p && 'now' in p && typeof p.now === 'string' ? p.now : '');
export const fixedOf = (p: Proxy | undefined): string => (p && 'fixed' in p && typeof p.fixed === 'string' ? p.fixed : '');
/** Built-ins that must never be offered for latency testing (DIRECT may be tested). */
export const BUILTIN = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'PASS-RULE', 'COMPATIBLE']);
export const canTest = (name: string) => !BUILTIN.has(name) || name === 'DIRECT';

const conns = (n: number) => `${n} ${plural(n, 'соединение', 'соединения', 'соединений')}`;
const connsEn = (n: number) => `${n} ${n === 1 ? 'connection' : 'connections'}`;
const m = defineMessages({
  switched: [(g: string, n: string) => `${g}: выбран ${n}`, (g: string, n: string) => `${g}: switched to ${n}`],
  pinnedIdle: [(g: string, n: string, w: string) => `${g}: закреплён ${n}, но сейчас работает ${w}`, (g: string, n: string, w: string) => `${g}: pinned to ${n}, but ${w} is in use now`],
  pinned: [(g: string, n: string) => `${g}: закреплён ${n}`, (g: string, n: string) => `${g}: pinned to ${n}`],
  unpinned: [(g: string, n: string, w: string) => `${g}: ${n} не закрепился, выбор остался автоматическим. Сейчас работает ${w}`, (g: string, n: string, w: string) => `${g}: ${n} was not pinned, the choice stays automatic. ${w} is in use now`],
  unsure: [(g: string, n: string) => `${g}: отправлено закрепление ${n}, но узнать, что работает сейчас, не удалось`, (g: string, n: string) => `${g}: asked to pin ${n}, but could not check what is in use now`],
  auto: [(g: string) => `${g}: снова выбирается автоматически`, (g: string) => `${g}: back to automatic`],
  failed: [(e: string) => `Не удалось: ${e}`, (e: string) => `Failed: ${e}`],
  testFailed: [(e: string) => `Проверка остановлена: ${e}`, (e: string) => `Test stopped: ${e}`],
  updated: [(p: string) => `Подписка обновлена: ${p}`, (p: string) => `Subscription updated: ${p}`],
  closed: [(n: number, of: number) => (n < of ? `Закрыто ${n} из ${of}, остальные ядро не закрыло` : `Закрыто: ${conns(n)}`), (n: number, of: number) => (n < of ? `Closed ${n} of ${of}, the core kept the rest` : `Closed: ${connsEn(n)}`)],
  closeOld: [(n: number) => `Закрыть старые: ${n}`, (n: number) => `Close old: ${n}`],
  closeTitle: [(n: number) => `Закрыть ${conns(n)}?`, (n: number) => `Close ${connsEn(n)}?`],
  closeBody: [(g: string) => `Они открыты через «${g}» и остаются на прежнем узле. Загрузки и звонки в них прервутся, приложения обычно подключаются заново сами.`, (g: string) => `They were opened through "${g}" and still use the previous node. Downloads and calls in them will be interrupted; apps usually reconnect by themselves.`],
  close: ['Закрыть', 'Close'],
});

/** All nodes that share a name: static node first, then one per provider. */
type Index = Record<string, string[]>;
interface State {
  loaded: boolean;
  error: string | null;
  /** By name. If several providers have the name, this is the first one: use `nodes` + memberKeys() to tell them apart. */
  map: Record<string, Proxy>;
  /** By key: plain name for groups and config nodes, nodeKey(provider, name) for provider nodes. No collisions. */
  nodes: Record<string, Proxy>;
  /** name -> keys of every node with that name */
  index: Index;
  /** group names in config order; GLOBAL is last */
  groups: string[];
  /** real subscriptions only (synthetic "Compatible" ones are dropped) */
  providers: ProxyProvider[];
  /** node name -> provider name (first match) */
  providerOf: Record<string, string>;
  /** keys being tested */
  testing: ReadonlySet<string>;
  progress: { done: number; total: number } | null;
  /** group name -> node being switched to (optimistic) */
  pending: Record<string, string>;
  busyProviders: ReadonlySet<string>;
  /** provider name -> reason of the last failed update */
  providerErrors: Record<string, string>;
  updateProgress: { done: number; total: number } | null;
}
const empty: State = { loaded: false, error: null, map: dict(), nodes: dict(), index: dict(), groups: [], providers: [], providerOf: dict(), testing: new Set(), progress: null, pending: dict(), busyProviders: new Set(), providerErrors: dict(), updateProgress: null };
export const useProxies = create<State>()(() => empty);
const get = useProxies.getState;
const set = useProxies.setState;

/* ---- identity ---- */
const SEP = '\u0000';
export const nodeKey = (provider: string, name: string) => (provider ? provider + SEP + name : name);
export const splitKey = (key: string) => { const i = key.indexOf(SEP); return i < 0 ? { provider: '', name: key } : { provider: key.slice(0, i), name: key.slice(i + 1) }; };
export const isAmbiguous = (index: Index, name: string) => (index[name]?.length ?? 0) > 1;

/**
 * The core lists group members by name only. For a name that exists in several providers the owner is
 * inferred: members of one provider stand next to each other in `all`, so the neighbours tell whose block it is.
 */
export function resolveMembers(all: readonly string[], index: Index): string[] {
  const out = all.map((n) => { const k = index[n]; return k && k.length > 1 ? '' : k?.[0] ?? n; });
  if (!out.includes('')) return out;
  const right: (string | undefined)[] = []; let r: string | undefined; const score = new Map<string, number>();
  for (let i = out.length - 1; i >= 0; i--) { right[i] = r; if (out[i]) { r = splitKey(out[i]!).provider; score.set(r, (score.get(r) ?? 0) + 1); } }
  const used = new Set<string>(); let left: string | undefined;
  out.forEach((k, i) => {
    if (!k) {
      const free = index[all[i]!]!.filter((x) => !used.has(x)); const pool = free.length ? free : index[all[i]!]!;
      const own = (p: string | undefined) => (p === undefined ? undefined : pool.find((x) => splitKey(x).provider === p));
      const best = [...pool].sort((a, b) => (score.get(splitKey(b).provider) ?? 0) - (score.get(splitKey(a).provider) ?? 0))[0]!;
      k = own(left) ?? own(right[i]) ?? best; out[i] = k; used.add(k);
    }
    left = splitKey(k).provider;
  });
  return out;
}
const memberCache = new WeakMap<readonly string[], { index: Index; keys: string[] }>();
/** Keys of the group's members, in the order of `all`. */
export function memberKeys(g: ProxyGroup, index: Index): string[] {
  const c = memberCache.get(g.all); if (c?.index === index) return c.keys;
  const keys = resolveMembers(g.all, index); memberCache.set(g.all, { index, keys }); return keys;
}
type View = Pick<State, 'nodes' | 'index'>;
/** Follow the current choice through nested groups: [key, …, leaf]. Safe against cycles. */
export function chainKeys({ nodes, index }: View, key: string): string[] {
  const out = [key]; const seen = new Set(out);
  for (let p = nodes[key]; isGroup(p); p = nodes[out.at(-1)!]) {
    const now = nowOf(p); if (!now) break;
    const next = memberKeys(p, index)[p.all.indexOf(now)] ?? index[now]?.[0] ?? now; // the core takes the first member with that name
    if (seen.has(next)) break;
    out.push(next); seen.add(next);
  }
  return out;
}
export const leafKey = (v: View, key: string) => chainKeys(v, key).at(-1)!;
/** Same by plain names, for screens that only have names. */
export function chainOf(map: Record<string, Proxy>, name: string): string[] {
  const out = [name]; const seen = new Set(out);
  for (let n = nowOf(map[name]); n && !seen.has(n); n = nowOf(map[n])) { out.push(n); seen.add(n); }
  return out;
}
export const resolveLeaf = (map: Record<string, Proxy>, name: string) => chainOf(map, name).at(-1)!;

/* ---- loading ---- */
export function buildState(a: Record<string, Proxy>, b: ProxyProvider[]): Pick<State, 'map' | 'nodes' | 'index' | 'groups' | 'providers' | 'providerOf'> {
  const map: Record<string, Proxy> = Object.create(null); const nodes: Record<string, Proxy> = Object.create(null); const index: Index = Object.create(null); const providerOf: Record<string, string> = Object.create(null);
  const providers = b.filter((p) => p.vehicleType !== 'Compatible' && p.name !== 'default').map((p) => ({ ...p, proxies: p.proxies ?? [] }));
  for (const [k, v] of Object.entries(a)) { map[k] = v; nodes[k] = v; index[k] = [k]; }
  for (const p of providers) for (const n of p.proxies) {
    const key = nodeKey(p.name, n.name); if (nodes[key]) continue;
    nodes[key] = n; (index[n.name] ??= []).push(key);
    if (!map[n.name]) { map[n.name] = n; providerOf[n.name] = p.name; }
  }
  const global = map.GLOBAL;
  const order = isGroup(global) ? new Map(global.all.map((n, i) => [n, i])) : new Map<string, number>();
  const at = (n: string) => (n === 'GLOBAL' ? 1e9 : (order.get(n) ?? 1e8));
  const groups = Object.values(a).filter(isGroup).map((g) => g.name).sort((x, y) => at(x) - at(y) || x.localeCompare(y));
  return { map, nodes, index, groups, providers, providerOf };
}
/** Bumped by every switch: a reply requested before it is outdated for `now` and `fixed`. */
let switchSeq = 0;
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** Reuse the old object when nothing visible changed, so rows do not re-render. */
function mergeGroup(old: Proxy | undefined, g: ProxyGroup, stale: boolean): ProxyGroup {
  if (!isGroup(old)) return g;
  const all = sameList(old.all, g.all) ? old.all : g.all;
  if (stale) g = { ...g, now: nowOf(old), ...('fixed' in g ? { fixed: fixedOf(old) } : {}) } as ProxyGroup;
  if (all === old.all && nowOf(old) === nowOf(g) && fixedOf(old) === fixedOf(g) && old.hidden === g.hidden && old.testUrl === g.testUrl && old.type === g.type && expectedOf(old) === expectedOf(g) && old.history?.at(-1)?.time === g.history?.at(-1)?.time) return old;
  return { ...g, all };
}

let loading: Promise<void> | null = null;
let loadingEpoch = -1;
/** Nodes tested while a list is on its way: that list may be older than the result. */
const fresh = new Set<string>();
/** Bumped when another core is chosen. Unlike `epoch` it stays the same when the link to this core comes back. */
let owner = 0;
/** Full reload. Concurrent calls share one request, unless the link was renewed since: that answer will be dropped. */
export function loadProxies(): Promise<void> {
  if (loading && loadingEpoch === useSession.getState().epoch) return loading;
  fresh.clear();
  const mine: Promise<void> = (async () => {
    const epoch = useSession.getState().epoch; const seq = switchSeq;
    try {
      const [a, b] = await Promise.all([api.proxies(), api.proxyProviders().catch((e) => { if (e instanceof ApiError && e.kind === 'unsupported') return { providers: {} }; throw e; })]);
      if (epoch !== useSession.getState().epoch) return;
      const next = buildState(a?.proxies ?? {}, Object.values(b?.providers ?? {}));
      for (const name of next.groups) next.map[name] = next.nodes[name] = mergeGroup(get().nodes[name], next.nodes[name] as ProxyGroup, seq !== switchSeq || name in get().pending);
      for (const key of fresh) { const was = get().nodes[key]; const now = next.nodes[key]; if (!was || !now || isGroup(now)) continue; next.nodes[key] = was; if (next.map[now.name] === now) next.map[now.name] = was; }
      set({ loaded: true, error: null, ...next });
    } catch (e) { if (!(e instanceof ApiError && e.kind === 'aborted') && epoch === useSession.getState().epoch) set({ error: text(e) }); }
  })().finally(() => { if (loading === mine) loading = null; });
  loading = mine; loadingEpoch = useSession.getState().epoch; return mine;
}
/** A request already in flight may carry data from before the change: wait it out. */
const reload = async () => { if (loading) await loading; await loadProxies(); };
/** Light refresh: only groups (current node, pin), cheap for the router. */
export async function refreshGroups() {
  try {
    const epoch = useSession.getState().epoch; const seq = switchSeq;
    const r = await api.groups();
    if (epoch !== useSession.getState().epoch || seq !== switchSeq) return;
    const { map: m0, nodes: n0, pending } = get(); let changed = false;
    const map = dict(m0); const nodes = dict(n0);
    for (const g of r?.proxies ?? []) { if (!n0[g.name]) continue; const x = mergeGroup(n0[g.name], g, g.name in pending); if (x !== n0[g.name]) { map[g.name] = nodes[g.name] = x; changed = true; } }
    if (changed) set({ map, nodes });
  } catch { /* next tick */ }
}

/* ---- latency readings ---- */
/** ms: 0 = no answer, undefined = never tested. `other`: measured against another URL, shown only as a hint. */
export interface Reading { ms: number | undefined; time?: string; other?: boolean }
const NOTHING: Reading = { ms: undefined };
const readings = new WeakMap<Proxy, Map<string, Reading>>();
/** Result for this exact URL. A failure on some other URL says nothing about this one, so it is never borrowed. */
export function readingOf(p: Proxy | undefined, url: string): Reading {
  if (!p) return NOTHING;
  let c = readings.get(p); if (!c) readings.set(p, (c = new Map()));
  let r = c.get(url);
  if (!r) {
    const own = p.extra?.[url]?.history?.at(-1); const any = p.history?.at(-1);
    const elsewhere = Object.values(p.extra ?? {}).some((x) => x?.history?.length);
    r = own ? { ms: own.delay, time: own.time } : !any ? NOTHING : !elsewhere ? { ms: any.delay, time: any.time } : any.delay > 0 ? { ms: any.delay, time: any.time, other: true } : NOTHING;
    c.set(url, r);
  }
  return r;
}
const newer = (a: Reading, b: Reading) => (a.ms === undefined ? b : b.ms === undefined ? a : !!a.other !== !!b.other ? (a.other ? b : a) : Date.parse(b.time ?? '') > Date.parse(a.time ?? '') ? b : a);
/** Test URL used for a group's members: the group's own, else the user's. */
export const testUrlOf = (group?: Proxy) => (isGroup(group) && group.testUrl) || useSettings.getState().testUrl;
/** Statuses the group's test accepts; undefined = any. */
export const expectedOf = (group?: Proxy) => (isGroup(group) && 'expectedStatus' in group ? group.expectedStatus : undefined);
/** A nested group has its own results and those of the node it uses now: the fresher one counts. */
export function memberReading(v: View, key: string, url: string): Reading {
  const p = v.nodes[key]; const own = readingOf(p, url);
  return isGroup(p) ? newer(readingOf(v.nodes[leafKey(v, key)], url), own) : own;
}
/** ms; 0 = timeout; undefined = never tested. Pass the group to read results for its own test URL. */
export function delayOf(map: Record<string, Proxy>, name: string, group?: Proxy): number | undefined {
  const url = testUrlOf(group); const leaf = resolveLeaf(map, name);
  return leaf === name ? readingOf(map[name], url).ms : newer(readingOf(map[leaf], url), readingOf(map[name], url)).ms;
}
/** Past results for the group's URL, oldest first (max 10 kept by the core). */
export function delayHistory(p: Proxy | undefined, group?: Proxy): DelayHistory[] {
  const own = p?.extra?.[testUrlOf(group)]?.history; if (own?.length) return own;
  return Object.values(p?.extra ?? {}).some((x) => x?.history?.length) ? [] : p?.history ?? [];
}

/* ---- latency tests: one sliding pool for the whole panel, results flushed in batches ---- */
interface Job { key: string; url: string; expected?: string; done: () => void }
let control = new AbortController();
let queue: Job[] = [];
let running = 0;
let finished = 0;
const open = new Map<string, number>(); // key -> unfinished jobs
const jobIds = new Set<string>();
const results: { key: string; url: string; delay: number; time: string }[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;

function flush() {
  clearTimeout(flushTimer); flushTimer = undefined;
  const s = get(); const nodes = dict(s.nodes); const map = dict(s.map);
  for (const { key, url, delay, time } of results) {
    const p = nodes[key]; if (!p) continue;
    const add = (h: DelayHistory[] | null | undefined) => [...(h ?? []), { time, delay }].slice(-10);
    const q = { ...p, alive: delay > 0 || (url !== useSettings.getState().testUrl && p.alive), history: add(p.history), extra: { ...p.extra, [url]: { alive: delay > 0, history: add(p.extra?.[url]?.history) } } } as Proxy;
    nodes[key] = q; if (map[p.name] === p) map[p.name] = q;
    fresh.add(key);
  }
  const had = results.length > 0; results.length = 0;
  const idle = !running && !queue.length;
  set({ ...(had ? { nodes, map } : {}), testing: new Set(open.keys()), progress: idle ? null : s.progress && { ...s.progress, done: finished } });
}
function endJob(j: Job) {
  jobIds.delete(j.url + SEP + j.key);
  const n = (open.get(j.key) ?? 1) - 1; if (n > 0) open.set(j.key, n); else open.delete(j.key);
  j.done();
}
export function cancelTests() {
  control.abort(); control = new AbortController();
  const rest = queue; queue = []; rest.forEach(endJob);
  finished = 0; set({ progress: null });
  if (!running) flush(); else flushTimer ??= setTimeout(flush, 0);
}
/** Browsers send six requests to one address at a time: the sixth place stays free for the user's own actions. */
const MAX_TESTS = 5;
function pump() {
  const limit = Math.min(MAX_TESTS, Math.max(1, useSettings.getState().testConcurrency));
  while (running < limit && queue.length) void runJob(queue.shift()!);
}
async function runJob(j: Job) {
  running++; const { signal } = control; const { provider, name } = splitKey(j.key); const timeout = useSettings.getState().testTimeout;
  let delay: number | undefined;
  try { delay = (await (provider ? api.providerNodeDelay(provider, name, j.url, timeout, signal, j.expected) : api.delay(name, j.url, timeout, signal, j.expected))).delay; }
  catch (e) {
    // 503 and 504 are the core's verdict on the node. Anything else says nothing about the node: keep its old result.
    if (e instanceof ApiError && (e.kind === 'timeout' || e.status === 503 || e.status === 504)) delay = 0;
    else if (e instanceof ApiError && (e.kind === 'network' || e.kind === 'unauthorized' || e.kind === 'mixed' || e.status === 400) && !signal.aborted) { cancelTests(); toast(getM(m).testFailed(text(e)), 'bad'); }
  }
  running--;
  if (!signal.aborted) { finished++; if (delay !== undefined) results.push({ key: j.key, url: j.url, delay, time: new Date().toISOString() }); }
  endJob(j); pump();
  if (!running && !queue.length) flush(); else flushTimer ??= setTimeout(flush, 200);
}
/** Test nodes (keys or plain names) against one URL. Groups in the list are tested through their current node. Never touches pins. */
export async function testNodes(names: readonly string[], url = useSettings.getState().testUrl, expected?: string): Promise<string | undefined> {
  const s = get(); const waits: Promise<void>[] = []; let added = 0; const any = (x?: string) => (x === '*' ? undefined : x || undefined); let strict = any(expected);
  if (!running && !queue.length) { finished = 0; }
  for (const n of new Set(names)) {
    const key = s.nodes[n] ? n : s.index[n]?.[0]; if (!key || !canTest(key)) continue;
    const from = s.providers.find((p) => p.name === splitKey(key).provider); const x = any(expected) ?? (from?.testUrl === url ? any(from.expectedStatus) : undefined); strict ??= x;
    const id = url + SEP + key; if (jobIds.has(id)) continue;
    jobIds.add(id); open.set(key, (open.get(key) ?? 0) + 1); added++;
    waits.push(new Promise((done) => queue.push({ key, url, expected: x, done })));
  }
  if (!added) return strict;
  set({ testing: new Set(open.keys()), progress: { done: finished, total: (s.progress?.total ?? 0) + added } });
  pump();
  await Promise.all(waits); return strict;
}
/** The core answers 200 with a delay even when the status was not the expected one, and counts the node as failed: only its own list tells. */
const afterTest = (expected?: string) => { flush(); return expected && expected !== '*' ? reload() : refreshGroups(); };
/** One node the way its group or subscription tests it. Without the expected status the core would count any answer as a success. */
export async function testNode(key: string, url: string, expected?: string) { await afterTest(await testNodes([key], url, expected)); }
/** Members of the group, on the group's own URL, one by one: unlike the core's group test this never clears a pin. */
export async function testGroup(name: string) {
  const g = get().nodes[name]; if (!isGroup(g)) return;
  await afterTest(await testNodes(memberKeys(g, get().index), testUrlOf(g), expectedOf(g)));
}
export async function testAll() {
  const { nodes, index } = get(); const url = useSettings.getState().testUrl; const own = new Map<string, string>(); const lists = new Map<string, string[]>();
  // A group with this very URL judges its members by its own expected status: this test must not say otherwise.
  for (const p of Object.values(nodes)) { const x = expectedOf(p); if (isGroup(p) && x && x !== '*' && testUrlOf(p) === url) for (const k of memberKeys(p, index)) if (!own.has(k)) own.set(k, x); }
  for (const [k, p] of Object.entries(nodes)) if (!isGroup(p)) { const x = own.get(k) ?? '*'; const l = lists.get(x); if (l) l.push(k); else lists.set(x, [k]); }
  await afterTest((await Promise.all([...lists].map(([x, keys]) => testNodes(keys, url, x)))).find(Boolean));
}
export async function testProvider(name: string) { const p = get().providers.find((x) => x.name === name); if (p) { await testNodes(p.proxies.map((n) => nodeKey(name, n.name)), p.testUrl || undefined, p.expectedStatus); await afterTest(p.expectedStatus); } }

/* ---- switching ---- */
const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fail = (e: unknown) => { if (!(e instanceof ApiError && e.kind === 'aborted')) toast(getM(m).failed(text(e)), 'bad'); };
const patchGroup = (name: string, p: { now?: string; fixed?: string }) => set((s) => {
  const g = s.nodes[name]; if (!isGroup(g)) return s;
  const next = { ...g, ...(p.now !== undefined ? { now: p.now } : {}), ...('fixed' in g && p.fixed !== undefined ? { fixed: p.fixed } : {}) } as Proxy;
  return { nodes: dict(s.nodes, { [name]: next }), map: dict(s.map, { [name]: next }) };
});
const setPending = (group: string, name?: string) => set((s) => { const p = dict(s.pending); if (name === undefined) delete p[group]; else p[group] = name; return { pending: p }; });
/** Requests of one group run in order, so quick taps end on the last choice. */
const lanes = new Map<string, Promise<void>>();
const turns = new Map<string, number>();
const confirmed = new Map<string, { now: string; fixed: string }>();
/** Selector: choose. URLTest/Fallback: pin. LoadBalance cannot be switched. The choice shows at once and rolls back on error. */
export function selectNode(group: string, name: string): Promise<void> {
  const g = get().nodes[group]; if (!isGroup(g) || g.type === 'LoadBalance') return Promise.resolve();
  if (!(group in get().pending) && nowOf(g) === name && (g.type === 'Selector' || fixedOf(g) === name)) return Promise.resolve();
  return change(group, { now: name, fixed: name }, () => api.select(group, name), async (last) => {
    // A pin on a node that does not answer is not used: ask the core which node works before counting old connections.
    if (g.type !== 'Selector' && !(await readPin(group, name, last))) return;
    await afterSwitch(group, name, g.type === 'Selector', last); await refreshGroups();
  });
}
/**
 * Reads this group alone, so switching another group cannot make the answer outdated. False: say nothing more and close nothing.
 * Fallback drops a pin on a dead node, and the one reply in which it does so names a wrong node: only the next one is right.
 */
async function readPin(group: string, name: string, last: () => boolean): Promise<boolean> {
  const t = getM(m); let p: Proxy;
  try { p = await api.proxy(group); if (p.type === 'Fallback' && fixedOf(p) !== name) p = await api.proxy(group); }
  catch { if (last()) toast(t.unsure(group, name)); return false; }
  if (!last()) return false;
  patchGroup(group, { now: nowOf(p), fixed: fixedOf(p) }); switchSeq++;
  if (fixedOf(p) === name) return true;
  toast(t.unpinned(group, name, nowOf(p))); return false;
}
/** "Close old" buttons on screen, by group. They are void after the next choice in that group. */
const offers = new Map<string, () => void>();
const dropOffer = (group: string) => { const run = offers.get(group); offers.delete(group); const x = run && useToasts.getState().items.find((i) => i.action?.run === run); if (x) dismissToast(x.id); };
/** Shows `to` at once, sends the request when the earlier ones of this group are done, and rolls back to what the core last confirmed. A later tap replaces a waiting one. */
function change(group: string, to: { now: string; fixed: string }, send: () => Promise<unknown>, then: (last: () => boolean) => Promise<void>): Promise<void> {
  const g = get().nodes[group] as ProxyGroup;
  if (!(group in get().pending)) confirmed.set(group, { now: nowOf(g), fixed: fixedOf(g) });
  const turn = (turns.get(group) ?? 0) + 1; turns.set(group, turn); switchSeq++; dropOffer(group);
  const core = owner; const last = () => turns.get(group) === turn && core === owner;
  patchGroup(group, to); setPending(group, to.now);
  const lane = (lanes.get(group) ?? Promise.resolve()).then(async () => {
    if (!last()) return false;
    try {
      await send(); if (core !== owner) return false;
      confirmed.set(group, to); if (!last()) return false;
      setPending(group); switchSeq++; return true;
    } catch (e) { if (last()) { patchGroup(group, confirmed.get(group)!); setPending(group); switchSeq++; } fail(e); return false; }
  });
  // Counting and closing old connections takes seconds, the next tap does not wait for it.
  lanes.set(group, lane.then(() => {})); return lane.then((ok) => (ok ? then(last) : undefined));
}
async function afterSwitch(group: string, name: string, plain: boolean, last: () => boolean) {
  const t = getM(m); const used = plain ? name : nowOf(get().nodes[group] as ProxyGroup) || name;
  const title = plain ? t.switched(group, name) : used === name ? t.pinned(group, name) : t.pinnedIdle(group, name, used);
  const old = await oldConnections(group, used).catch(() => [] as string[]); if (!last()) return;
  if (useSettings.getState().closeOnSwitch) { const n = await closeMany(old); toast(`${title}. ${t.closed(n, old.length)}`, n < old.length ? 'bad' : 'good'); return; }
  const run = () => void (async () => {
    if (!useSettings.getState().viewOnly && await confirm({ title: t.closeTitle(old.length), body: t.closeBody(group), confirmLabel: t.close, danger: true }) && last()) { const n = await closeMany(old); toast(t.closed(n, old.length), n < old.length ? 'bad' : 'good'); }
  })();
  if (old.length) offers.set(group, run);
  toast(title, 'good', old.length ? { label: t.closeOld(old.length), run } : undefined);
}
/** Ids of connections that go through `group` but not through its member `name`. `chains` is node first, group after its member. */
export const connectionsOffMember = (list: readonly Pick<Connection, 'id' | 'chains'>[], group: string, name: string) => list.filter((c) => { const i = c.chains.indexOf(group); return i > 0 && c.chains[i - 1] !== name; }).map((c) => c.id);
async function liveConnections(): Promise<readonly Connection[]> {
  const s = useConnections.getState(); if (s.loaded && !s.paused && s.stream === 'open') return s.active;
  // The list on screen is frozen or not running: take one fresh snapshot.
  return new Promise((resolve) => { let stop: (() => void) | undefined; const end = (v: readonly Connection[]) => { clearTimeout(timer); resolve(v); setTimeout(() => stop?.()); }; const timer = setTimeout(() => end([]), 4000); stop = streams.connections((x) => end(x.connections ?? [])); });
}
const oldConnections = async (group: string, name: string) => connectionsOffMember(await liveConnections(), group, name);
/** URLTest / Fallback: drop the pin, let the core choose again. */
export function unfixGroup(group: string): Promise<void> {
  const g = get().nodes[group]; if (!isGroup(g)) return Promise.resolve();
  return change(group, { now: nowOf(g), fixed: '' }, () => api.unfix(group), async () => { toast(getM(m).auto(group), 'good'); await refreshGroups(); });
}
/** Returns how many were closed. */
export async function closeMany(ids: string[]) {
  let i = 0; let ok = 0;
  await Promise.all(Array.from({ length: Math.min(8, ids.length) }, async () => { while (i < ids.length) await api.closeConnection(ids[i++]!).then(() => { ok++; }, () => {}); }));
  return ok;
}

/* ---- subscriptions ---- */
export const canUpdate = (p: ProxyProvider) => p.vehicleType === 'HTTP' || p.vehicleType === 'File';
async function pull(name: string): Promise<string | null> {
  set((s) => { const e = dict(s.providerErrors); delete e[name]; return { busyProviders: new Set([...s.busyProviders, name]), providerErrors: e }; });
  let error: string | null = null;
  try { await api.updateProvider(name); } catch (e) { if (!(e instanceof ApiError && e.kind === 'aborted')) error = text(e); }
  set((s) => { const b = new Set(s.busyProviders); b.delete(name); return { busyProviders: b, providerErrors: error ? dict(s.providerErrors, { [name]: error }) : s.providerErrors }; });
  return error;
}
export async function updateProvider(name: string, quiet = false): Promise<boolean> {
  if (get().busyProviders.has(name)) return false;
  const core = owner; const error = await pull(name);
  if (core !== owner) return false;
  if (error) { if (!quiet) fail(new Error(error)); return false; }
  await reload(); if (!quiet) toast(getM(m).updated(name), 'good');
  return true;
}
/** Two at a time: the router downloads and parses each one. Errors stay in `providerErrors`. */
export async function updateAllProviders(): Promise<{ ok: number; failed: number }> {
  const list = get().providers.filter((p) => canUpdate(p) && !get().busyProviders.has(p.name)).map((p) => p.name);
  if (get().updateProgress || !list.length) return { ok: 0, failed: 0 };
  const core = owner; let i = 0; let failed = 0; let done = 0;
  set({ updateProgress: { done, total: list.length } });
  await Promise.all([0, 1].map(async () => { while (i < list.length && core === owner) { if (await pull(list[i++]!)) failed++; done++; if (core === owner) set({ updateProgress: { done, total: list.length } }); } }));
  if (core === owner) await reload();
  if (core !== owner) return { ok: 0, failed: 0 };
  set({ updateProgress: null });
  return { ok: done - failed, failed };
}

registerStore({
  reset: () => { owner++; [...offers.keys()].forEach(dropOffer); cancelTests(); clearTimeout(flushTimer); flushTimer = undefined; results.length = 0; confirmed.clear(); lanes.clear(); turns.clear(); switchSeq++; loading = null; set(empty); },
  online: () => void loadProxies(),
});
