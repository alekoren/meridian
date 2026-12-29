import { addressesOf, ROUTER } from '@/features/devices/model';
import { dayKey, type HistoryData, dayStart, hourStart, OTHER_SITE, type CoverRow, type DayRow, type HourRow } from '@/stores/history';

export type RangeDays = 1 | 7 | 30;
export type Dim = 'device' | 'site' | 'node' | 'group' | 'rule';
export interface Bucket { t: number; end: number; up: number; down: number; /** share of the elapsed part of the bucket that was watched, 0..1 */ cover: number; state: 'data' | 'gap' | 'future' }

type Names = Readonly<Record<string, string>>;
/** `device=` from a link: an address, a name with all its addresses, or `core`. The shown name of the router works too: older links carry it. */
export function deviceMatch(value: string, names: Names, router: string): (ip: string) => boolean { const set = addressesOf(value, names); if (deviceValue(value, names, router) === ROUTER) set.add(''); return (ip) => set.has(ip); }
export const deviceValue = (name: string, names: Names, router: string) => (name === router && !Object.values(names).includes(name) ? ROUTER : name);
export const rangeStart = (days: number, now: number) => dayStart(now, 1 - days);
/** Buckets of the range in local time. A bucket nobody watched is a gap, not zero traffic. */
export function buildTimeline(o: { days: number; unit: 'hour' | 'day'; now: number; hours: HourRow[]; cover: CoverRow[]; device?: (ip: string) => boolean }): Bucket[] {
  const { days, unit, now } = o; const start = rangeStart(days, now); const end = dayStart(now, 1); const out: Bucket[] = []; const index = new Map<string | number, Bucket>();
  const key = (t: number) => (unit === 'day' ? dayKey(t) : hourStart(t));
  for (let t = start, i = 0; t < end;) { const next = unit === 'day' ? dayStart(start, ++i) : t + 3600e3; const b: Bucket = { t, end: next, up: 0, down: 0, cover: 0, state: t > now ? 'future' : 'gap' }; out.push(b); index.set(key(t), b); t = next; }
  for (const c of o.cover) { const b = index.get(key(c.hour)); if (b) b.cover += c.secs; }
  for (const b of out) { const elapsed = Math.max(1, (Math.min(b.end, now) - b.t) / 1000); b.cover = Math.min(1, b.cover / elapsed); }
  for (const h of o.hours) { if (o.device && !o.device(h.device)) continue; const b = index.get(key(h.hour)); if (b) { b.up += h.up; b.down += h.down; } }
  for (const b of out) if (b.cover > 0 || b.up + b.down > 0) b.state = 'data';
  return out;
}
export function watched(cover: CoverRow[], from: number, to: number) { let s = 0; for (const c of cover) if (c.hour >= from && c.hour < to) s += Math.min(3600, c.secs); return s; }

/** An hour counts for comparison when at least this much of it was watched in both periods. */
const FULL = 3000;
/**
 * Compares only pairs of finished hours watched in both periods, so different recording time cannot look like
 * different traffic. null = fewer than two such hours.
 */
export function comparePeriods(o: { days: number; now: number; hours: HourRow[]; cover: CoverRow[]; device?: (ip: string) => boolean }): { matched: number; cur: number; prev: number } | null {
  const secs = new Map(o.cover.map((c) => [c.hour, c.secs])); const sums = new Map<number, number>();
  for (const h of o.hours) if (!o.device || o.device(h.device)) sums.set(h.hour, (sums.get(h.hour) ?? 0) + h.up + h.down);
  let watchedNow = 0; let matched = 0; let cur = 0; let prev = 0; const stop = hourStart(o.now);
  for (let t = rangeStart(o.days, o.now); t < stop; t += 3600e3) {
    const d = new Date(t); const p = new Date(d.getFullYear(), d.getMonth(), d.getDate() - o.days, d.getHours(), d.getMinutes()).getTime();
    if ((secs.get(t) ?? 0) < FULL) continue;
    watchedNow++; if ((secs.get(p) ?? 0) < FULL) continue;
    matched++; cur += sums.get(t) ?? 0; prev += sums.get(p) ?? 0;
  }
  // With 30 days kept, almost the whole previous month is already deleted: a few hours must not speak for all of it.
  return matched >= 2 && matched * 2 >= watchedNow && prev > 0 ? { matched, cur, prev } : null;
}

/** Finished days no longer change: a refresh reads only today and replaces that part. */
export function mergeToday(old: HistoryData, today: HistoryData, now: number): HistoryData {
  const d = dayKey(now); const h = dayStart(now);
  return { days: [...old.days.filter((r) => r.day < d), ...today.days], hours: [...old.hours.filter((r) => r.hour < h), ...today.hours], cover: [...old.cover.filter((r) => r.hour < h), ...today.cover], available: today.available };
}

export interface RankRow { key: string; up: number; down: number }
export function rankBy(rows: DayRow[], keyOf: (r: DayRow) => string): RankRow[] {
  const m = new Map<string, RankRow>();
  for (const r of rows) { const k = keyOf(r); const x = m.get(k); if (x) { x.up += r.up; x.down += r.down; } else m.set(k, { key: k, up: r.up, down: r.down }); }
  return [...m.values()].sort((a, b) => b.up + b.down - a.up - a.down || a.key.localeCompare(b.key));
}

/** Site names come from the network: a cell must never start a spreadsheet formula. */
const cell = (v: string | number, sep: string) => { if (typeof v === 'number') return String(Math.round(v)); const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return s.includes(sep) || /["\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (rows: (string | number)[][], sep: string) => '\ufeff' + rows.map((r) => r.map((v) => cell(v, sep)).join(sep)).join('\r\n') + '\r\n';
export { OTHER_SITE };
