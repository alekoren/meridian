/**
 * Traffic history collected by this browser while the panel is open. The core keeps none.
 * day rows:   backend | YYYY-MM-DD (local) | device | site | node | group | rule -> up, down
 * hour rows:  backend | local hour start (ms) | device                           -> up, down
 * cover rows: backend | local hour start (ms) -> seconds actually watched, so a gap is never shown as zero traffic
 */
import { siteOf } from '@/lib/domain';
import { readJson, writeJson } from '@/lib/storage';
import { uid } from '@/lib/id';
import type { Conn } from './connections';
import { onTraffic, registerStore, useSession } from './session';
import { useSettings } from './settings';

export interface DayRow { backend: string; day: string; device: string; /** OTHER_SITE = small sites folded together */ site: string; node: string; group: string; /** "Type,payload"; '' = no rule (global/direct mode) */ rule: string; up: number; down: number }
export interface HourRow { backend: string; hour: number; device: string; up: number; down: number }
export interface CoverRow { backend: string; hour: number; secs: number }
export interface Delta { c: Pick<Conn, 'device' | 'target' | 'chains' | 'rule' | 'rulePayload'> & { /** saves working it out again from `target` */ site?: string }; up: number; down: number }
export const OTHER_SITE = '*';

/* ---------- calendar (local time, safe for DST and half-hour zones) ---------- */
const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (t: number | Date) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** Subtracts the minutes instead of rebuilding the date, so the repeated hour of a clock change stays two hours. */
export const hourStart = (t: number) => { const d = new Date(t); return t - d.getMinutes() * 60e3 - d.getSeconds() * 1e3 - d.getMilliseconds(); };
/** Local midnight `shift` days away from the day of `t`. */
export const dayStart = (t: number, shift = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + shift).getTime(); };
export const ruleKey = (c: { rule: string; rulePayload: string }) => (c.rule ? c.rule + (c.rulePayload ? `,${c.rulePayload}` : '') : '');

/* ---------- who records ---------- */
export interface Lease { id: string; t: number }
/** Always the same length: a full storage refuses a longer value, and a released mark that cannot be taken again lets every tab record. */
export const padLease = (l: Lease) => ({ ...l, pad: ''.padEnd(48 - JSON.stringify(l).length) });
export interface Batch { from: number; to: number; rows: Delta[]; /** seconds watched */ secs: number }
/** A lease older than this belongs to a tab that is gone or frozen. */
export const LEASE_TTL = 5000;
/** Bytes that arrive after a longer silence (sleep, frozen tab) belong to an unknown time: they are not recorded. */
export const MAX_GAP = 90_000;
const STALL = 2500;
const SETTLE = 300;
/**
 * Only one tab per browser and core records, otherwise traffic is counted twice. The others hold the last seconds,
 * so nothing is lost when the recording tab closes. A new claim is confirmed by a message at least SETTLE later (tabs of
 * different processes see each other's localStorage with a delay): of two tabs that claim at once only the last writer continues.
 */
export class Recorder {
  private confirmed = false;
  private held: Batch[] = [];
  private takeFrom = 0;
  private claimed = 0;
  private last = 0;
  private lastRows = 0;
  private stall: { from: number; until: number } | null = null;
  constructor(private id: string, private read: () => Lease | null, private write: (l: Lease) => void, private sink: (b: Batch) => void) {}
  /** One /traffic message: proof that this second was watched, even if nothing was transferred. */
  tick(now: number) {
    const from = Math.min(this.last || now, now); const gap = now - from; this.last = now;
    if (gap > STALL) this.stall = { from, until: now + 3000 };
    this.emit({ from, to: now, rows: [], secs: gap > 0 && gap <= MAX_GAP ? gap / 1000 : 0 });
  }
  /** `seen`: time of the previous snapshot. /traffic may come back long before /connections, so its ticks do not prove that these bytes are recent. */
  add(rows: Delta[], now: number, seen = now) {
    const since = Math.max(0, now - (this.last || now)); const stalled = this.stall && now <= this.stall.until;
    let from = stalled ? this.stall!.from : since > STALL ? this.last : now - Math.min(1000, Math.max(0, now - this.lastRows));
    if (now - seen > STALL) from = Math.min(from, seen);
    this.stall = null; this.last = this.lastRows = now;
    if (now - from > MAX_GAP) return;
    this.emit({ from, to: now, rows, secs: since / 1000 });
  }
  private emit(b: Batch) {
    const l = this.read(); const now = b.to;
    if (l?.id === this.id) {
      if (!this.confirmed && now >= this.claimed && now - this.claimed < SETTLE) { this.held.push(b); return; }
      if (b.rows.length || Math.abs(now - l.t) > 900) this.write({ id: this.id, t: now });
      // What lies mostly before the takeover was already recorded by the previous tab.
      const list = this.confirmed ? [b] : [...this.held, b].filter((h) => (h.from + h.to) / 2 >= this.takeFrom);
      this.confirmed = true; this.held = []; list.forEach(this.sink); return;
    }
    this.confirmed = false;
    this.held = [...this.held.filter((h) => now - h.to <= LEASE_TTL + 3000), b];
    if (l?.id && Math.abs(now - l.t) <= LEASE_TTL) return;
    this.takeFrom = l?.t ?? 0; this.claimed = now; this.write({ id: this.id, t: now });
  }
  /** Hand over at once when the tab closes, the core changes or recording is turned off. */
  release(now: number) { if (this.read()?.id === this.id) this.write({ id: '', t: Math.min(now, this.last || now) }); this.confirmed = false; this.held = []; this.last = this.lastRows = 0; this.stall = null; }
}

/* ---------- buckets ---------- */
export interface Buffer { days: Map<string, DayRow>; hours: Map<string, HourRow>; cover: Map<string, CoverRow> }
export const newBuffer = (): Buffer => ({ days: new Map(), hours: new Map(), cover: new Map() });
const dayId = (r: DayRow) => `${r.backend}\u0000${r.day}\u0000${r.device}\u0000${r.site}\u0000${r.node}\u0000${r.group}\u0000${r.rule}`;
const hourId = (r: { backend: string; hour: number; device?: string }) => `${r.backend}\u0000${r.hour}\u0000${r.device ?? ''}`;
const sum = <T extends { up: number; down: number }>(map: Map<string, T>, k: string, r: T) => { const o = map.get(k); if (o) { o.up += r.up; o.down += r.down; } else map.set(k, { ...r }); };
export function addBatch(buf: Buffer, backend: string, b: Batch) {
  const day = dayKey(b.to); const hour = hourStart(b.to);
  if (b.secs > 0) { const k = hourId({ backend, hour }); const c = buf.cover.get(k); if (c) c.secs += b.secs; else buf.cover.set(k, { backend, hour, secs: b.secs }); }
  for (const { c, up, down } of b.rows) {
    if (!(up > 0 || down > 0)) continue;
    const d: DayRow = { backend, day, device: c.device, site: c.site ?? siteOf(c.target), node: c.chains[0] ?? '', group: c.chains.at(-1) ?? '', rule: ruleKey(c), up, down };
    sum(buf.days, dayId(d), d);
    const h: HourRow = { backend, hour, device: c.device, up, down }; sum(buf.hours, hourId(h), h);
  }
}
/** Keeps the largest rows of a finished day and folds the rest into OTHER_SITE. Torrents alone can add thousands of addresses a day. */
export function compactDay(rows: DayRow[], keep = 1200): DayRow[] {
  if (rows.length <= keep) return rows;
  const sorted = [...rows].sort((a, b) => b.up + b.down - a.up - a.down); const out = new Map<string, DayRow>();
  for (const [i, r] of sorted.entries()) { const x = i < keep ? r : { ...r, site: OTHER_SITE }; sum(out, dayId(x), x); }
  return [...out.values()];
}

/* ---------- storage ---------- */
let db: Promise<IDBDatabase | null> | null = null;
/** false once the browser refused IndexedDB: then nobody would ever pick up a tail */
let kept = true;
function open() {
  db ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const r = indexedDB.open('meridian', 2);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (d.objectStoreNames.contains('day')) d.deleteObjectStore('day'); // v1 rows had no rule; never released
        d.createObjectStore('day', { keyPath: ['backend', 'day', 'device', 'site', 'node', 'group', 'rule'] });
        if (!d.objectStoreNames.contains('hour')) d.createObjectStore('hour', { keyPath: ['backend', 'hour', 'device'] });
        d.createObjectStore('cover', { keyPath: ['backend', 'hour'] });
      };
      r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); db = null; }; d.onclose = () => { db = null; }; resolve(d); };
      r.onerror = () => resolve(null); r.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  void db.then((d) => { kept = !!d; });
  return db;
}
const STORES = ['day', 'hour', 'cover'] as const;
const FIELDS = ['days', 'hours', 'cover'] as const;
const finished = (tx: IDBTransaction) => new Promise<boolean>((ok) => { tx.oncomplete = () => ok(true); tx.onerror = tx.onabort = () => ok(false); });
const result = <T>(r: IDBRequest<T>, fallback: T) => new Promise<T>((ok) => { r.onsuccess = () => ok(r.result); r.onerror = () => ok(fallback); });

let buf = newBuffer();
let timer: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<unknown> = Promise.resolve();
const serial = <T>(f: () => Promise<T>): Promise<T> => { const p = chain.then(f, f); chain = p.catch(() => {}); return p; };
const active = () => useSession.getState().activeId ?? '';

/**
 * A closing page cannot finish an IndexedDB transaction, so what is not written yet goes to localStorage in one step
 * and the next flush of any tab adds it. Tabs see each other's localStorage late: a marker written in the same
 * transaction makes sure that a tail is added once.
 */
const TAIL = 'meridian:tail.';
interface Tail { key: string; at: number; days: DayRow[]; hours: HourRow[]; cover: CoverRow[] }
export function saveTail(b: Buffer, id: string, at = Date.now()): boolean {
  if (!b.days.size && !b.hours.size && !b.cover.size) return true;
  try { localStorage.setItem(`${TAIL}${id}.${at}`, JSON.stringify({ at, days: [...b.days.values()], hours: [...b.hours.values()], cover: [...b.cover.values()] })); return true; } catch { return false; }
}
export function readTails(): Tail[] {
  const out: Tail[] = [];
  try {
    for (const key of Object.keys(localStorage).filter((k) => k.startsWith(TAIL))) {
      let d: Partial<Tail> | null = null; try { d = JSON.parse(localStorage.getItem(key) ?? '') as Partial<Tail>; } catch { /* damaged */ }
      if (typeof d?.at !== 'number' || ![d.days, d.hours, d.cover].every(Array.isArray)) localStorage.removeItem(key);
      else out.push({ ...(d as Tail), key });
    }
  } catch { /* no localStorage */ }
  return out;
}

/** Adds buffered deltas to IndexedDB. Without storage they stay in memory, so this session is still visible. */
export const flushHistory = () => serial(async () => {
  clearTimeout(timer); timer = undefined; const tails = readTails();
  if (!buf.days.size && !buf.hours.size && !buf.cover.size && !tails.length) return;
  const base = await open(); if (!base) return;
  const mine = buf; buf = newBuffer(); let ok = false;
  try {
    const tx = base.transaction(STORES, 'readwrite'); const end = finished(tx);
    const add = <T extends object>(store: IDBObjectStore, key: IDBValidKey, row: T, merge: (old: T) => T) => { const g = store.get(key) as IDBRequest<T | undefined>; g.onsuccess = () => { store.put(g.result ? merge(g.result) : row); }; };
    const plus = <T extends { up: number; down: number }>(r: T) => (o: T) => ({ ...r, up: r.up + o.up, down: r.down + o.down });
    const write = (d: Pick<Tail, (typeof FIELDS)[number]>) => {
      for (const r of d.days) add(tx.objectStore('day'), [r.backend, r.day, r.device, r.site, r.node, r.group, r.rule], r, plus(r));
      for (const r of d.hours) add(tx.objectStore('hour'), [r.backend, r.hour, r.device], r, plus(r));
      for (const r of d.cover) add(tx.objectStore('cover'), [r.backend, r.hour], r, (o) => ({ ...r, secs: r.secs + o.secs }));
    };
    write({ days: [...mine.days.values()], hours: [...mine.hours.values()], cover: [...mine.cover.values()] });
    const marks = tx.objectStore('cover');
    // `hour` holds the time of closing, so retention removes old markers together with old rows.
    for (const t of tails) { const g = marks.get([t.key, t.at]); g.onsuccess = () => { if (g.result) return; marks.put({ backend: t.key, hour: t.at, secs: 0 }); write(t); }; }
    ok = await end;
    if (ok) for (const t of tails) try { localStorage.removeItem(t.key); } catch { /* the marker is enough */ }
  } catch { db = null; }
  if (ok) return;
  // Full disk or an aborted transaction: put the numbers back and try later.
  for (const [k, r] of mine.days) sum(buf.days, k, r);
  for (const [k, r] of mine.hours) sum(buf.hours, k, r);
  for (const [k, r] of mine.cover) { const c = buf.cover.get(k); if (c) c.secs += r.secs; else buf.cover.set(k, r); }
});

/** Adds ready rows, e.g. the invented past of the demo build. */
export function importHistory(d: { days: DayRow[]; hours: HourRow[]; cover: CoverRow[] }) {
  for (const r of d.days) sum(buf.days, dayId(r), r);
  for (const r of d.hours) sum(buf.hours, hourId(r), r);
  for (const r of d.cover) buf.cover.set(hourId(r), r);
  return flushHistory();
}

export interface HistoryData { days: DayRow[]; hours: HourRow[]; cover: CoverRow[]; /** false = the browser refused storage: only this session is known */ available: boolean }
/** Rows of the active core since `from` (ms). `daysFrom` limits the detailed rows when only totals are needed for the earlier part. */
export async function queryHistory(from: number, daysFrom = from): Promise<HistoryData> {
  await flushHistory();
  return serial(async () => {
    const b = active(); const base = await open(); const h0 = hourStart(from); const d0 = dayKey(daysFrom);
    const local = { days: [...buf.days.values()].filter((r) => r.backend === b && r.day >= d0), hours: [...buf.hours.values()].filter((r) => r.backend === b && r.hour >= h0), cover: [...buf.cover.values()].filter((r) => r.backend === b && r.hour >= h0) };
    if (!base) return { ...local, available: false };
    try {
      const tx = base.transaction(STORES);
      const [days, hours, cover] = await Promise.all([
        result<DayRow[]>(tx.objectStore('day').getAll(IDBKeyRange.bound([b, d0], [b, '\uffff'])), []),
        result<HourRow[]>(tx.objectStore('hour').getAll(IDBKeyRange.bound([b, h0], [b, Infinity, []])), []),
        result<CoverRow[]>(tx.objectStore('cover').getAll(IDBKeyRange.bound([b, h0], [b, Infinity])), []),
      ]);
      // Buffers are empty here unless the last write failed.
      return { days: [...days, ...local.days], hours: [...hours, ...local.hours], cover: [...cover, ...local.cover], available: true };
    } catch { db = null; return { ...local, available: false }; }
  });
}
/** Delete what is older than the local day of `before`; omit to delete everything for the active core. */
export const clearHistory = (before?: number) => flushHistory().then(() => serial(async () => {
  const b = active();
  if (before == null) for (const m of [buf.days, buf.hours, buf.cover]) for (const [k, r] of m) if (r.backend === b) m.delete(k);
  const base = await open(); if (!base) return;
  const tx = base.transaction(STORES, 'readwrite'); const end = finished(tx);
  for (const s of STORES) tx.objectStore(s).delete(olderThan(s, b, before));
  if (!(await end)) throw new Error('not deleted');
}));
const olderThan = (store: (typeof STORES)[number], b: string, before?: number) => IDBKeyRange.bound([b], before == null ? [b, []] : [b, store === 'day' ? dayKey(before) : dayStart(before)], true, true);

/** Retention for every core, and compaction of finished days. */
export const maintainHistory = (now = Date.now()) => serial(async () => {
  const base = await open(); if (!base) return;
  const before = dayStart(now, -useSettings.getState().historyDays); const today = dayKey(now);
  try {
    const tx = base.transaction(STORES, 'readwrite'); const end = finished(tx);
    // Arrays sort after strings and numbers, so [backend, []] is past every row of that backend.
    for (const s of STORES) { const store = tx.objectStore(s); const c = store.openKeyCursor(); c.onsuccess = () => { const cur = c.result; if (!cur) return; const b = (cur.key as IDBValidKey[])[0] as string; store.delete(olderThan(s, b, before)); cur.continue([b, []]); }; }
    await end;
    const seen = base.transaction('day').objectStore('day'); const counts = new Map<string, [string, string]>();
    await new Promise<void>((ok) => { const c = seen.openKeyCursor(); c.onerror = () => ok(); c.onsuccess = () => { const cur = c.result; if (!cur) { ok(); return; } const [b, d] = cur.key as string[]; if (d! < today) counts.set(`${b} ${d}`, [b!, d!]); cur.continue([b!, d!, []]); }; });
    for (const [b, d] of counts.values()) {
      const range = IDBKeyRange.bound([b, d], [b, d, []]); const w = base.transaction('day', 'readwrite'); const done = finished(w); const store = w.objectStore('day');
      const n = store.count(range);
      n.onsuccess = () => { if (n.result <= 1500) return; const g = store.getAll(range) as IDBRequest<DayRow[]>; g.onsuccess = () => { store.delete(range); for (const r of compactDay(g.result)) store.put(r); }; };
      await done;
    }
  } catch { db = null; }
});

/* ---------- wiring ---------- */
const TAB = uid();
const leaseKey = () => `recorder.${active()}`;
let day = '';
const recorder = new Recorder(TAB, () => readJson<Lease | null>(leaseKey(), null), (l) => writeJson(leaseKey(), padLease(l)), (b) => {
  addBatch(buf, active(), b);
  timer ??= setTimeout(() => void flushHistory(), 20_000);
  const d = dayKey(b.to); if (day && d !== day) setTimeout(() => void maintainHistory(), 5000); day = d;
});
const enabled = () => useSettings.getState().recordHistory && !!active();
/** Called by the connections store with the bytes added since its previous snapshot. */
export function recordDeltas(list: Delta[], now: number, seen?: number) { if (enabled()) recorder.add(list, now, seen); }
onTraffic(() => { if (enabled()) recorder.tick(Date.now()); });
registerStore({ reset: () => recorder.release(Date.now()), online: () => {} });
useSettings.subscribe((s, p) => { if (p.recordHistory && !s.recordHistory) { recorder.release(Date.now()); void flushHistory(); } });
// historyDays takes effect at the next start or midnight: reacting to every typed digit ("3" on the way to "30") would delete data.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    // The delay leaves a page that is closing right now to `pagehide`: a flush cut off half-way would lose its rows.
    if (document.visibilityState === 'hidden') setTimeout(() => void flushHistory(), 50);
  });
  addEventListener('pagehide', () => { recorder.release(Date.now()); if (kept && saveTail(buf, TAB)) buf = newBuffer(); else void flushHistory(); });
  setTimeout(() => void maintainHistory(), 15_000);
}
