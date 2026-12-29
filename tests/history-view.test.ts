import { describe, expect, it } from 'vitest';
import { axisStep } from '@/ui/charts';
import { buildTimeline, mergeToday, comparePeriods, rankBy, toCsv, watched } from '@/features/analytics/data';
import { buildFlow, layout, matches, selected, toggle } from '@/features/analytics/flow';
import { type CoverRow, dayStart, type HourRow } from '@/stores/history';

const now = new Date(2026, 11, 29, 12, 30).getTime(); const H = 3600e3; const today = dayStart(now);
const hr = (hour: number, down: number, device = 'a'): HourRow => ({ backend: 'x', hour, device, up: 0, down });
const cv = (hour: number, secs = 3600): CoverRow => ({ backend: 'x', hour, secs });

describe('timeline', () => {
  it('tells a gap, an idle hour and the future apart', () => {
    const b = buildTimeline({ days: 1, unit: 'hour', now, hours: [hr(today + 9 * H, 500), hr(today + 9 * H, 70, 'b')], cover: [cv(today + 9 * H), cv(today + 10 * H), cv(today + 12 * H, 900)], device: (d) => d === 'a' });
    expect(b.length).toBe(24); expect([b[8]!.state, b[9]!.state, b[10]!.state, b[13]!.state]).toEqual(['gap', 'data', 'data', 'future']);
    expect(b[9]!.down).toBe(500); expect(b[10]!.down).toBe(0); expect(b[12]!.cover).toBeCloseTo(0.5);
  });
  it('days add up from hours', () => {
    const b = buildTimeline({ days: 7, unit: 'day', now, hours: [hr(dayStart(now, -1) + 23 * H, 1), hr(today, 2)], cover: [cv(today)] });
    expect(b.length).toBe(7); expect(b.map((x) => x.down)).toEqual([0, 0, 0, 0, 0, 1, 2]);
    expect(watched([cv(today, 9999), cv(today - H)], today, now)).toBe(3600);
  });
});
describe('comparison', () => {
  const prev = dayStart(now, -1);
  it('uses only hours watched in both periods', () => {
    const cover = [9, 10, 11].map((h) => cv(today + h * H)).concat([10, 11, 20].map((h) => cv(prev + h * H)));
    const hours = [hr(today + 9 * H, 999), hr(today + 10 * H, 30), hr(today + 11 * H, 30), hr(prev + 10 * H, 10), hr(prev + 11 * H, 20), hr(prev + 20 * H, 999)];
    expect(comparePeriods({ days: 1, now, hours, cover })).toEqual({ matched: 2, cur: 60, prev: 30 });
  });
  it('refuses when a few hours would speak for the whole period', () => {
    // 30 days kept: of the previous 30 days only the first morning is left.
    const from = dayStart(now, -30); const cover: CoverRow[] = []; const hours: HourRow[] = [];
    for (let h = from; h < now; h += H) { cover.push(cv(h)); hours.push(hr(h, h >= today ? 30 : 10)); }
    expect(comparePeriods({ days: 30, now, hours, cover })).toBeNull();
    // Open two hours a day in both periods: few hours, but all of them comparable.
    const some = (d: number) => [9, 10].map((h) => dayStart(now, d) + h * H); const all = Array.from({ length: 60 }, (_, i) => some(i - 59)).flat();
    expect(comparePeriods({ days: 30, now, hours: all.map((h) => hr(h, 5)), cover: all.map((h) => cv(h)) })?.matched).toBe(60);
  });
  it('refuses when the previous period was not watched', () => { expect(comparePeriods({ days: 1, now, hours: [hr(today, 5)], cover: [cv(today), cv(today + H)] })).toBeNull(); });
});
it('ranking and CSV', () => {
  const row = (site: string, down: number) => ({ backend: 'x', day: 'd', device: 'a', site, node: 'n', group: 'g', rule: '', up: 0, down });
  expect(rankBy([row('a', 1), row('b', 5), row('a', 3)], (r) => r.site).map((r) => [r.key, r.down])).toEqual([['b', 5], ['a', 4]]);
  expect(toCsv([['=HYPERLINK("x")', 'a;b', 1.6]], ';')).toBe('\ufeff"\'=HYPERLINK(""x"")";"a;b";2\r\n');
});
describe('flow', () => {
  const items = [{ path: ['tv', 'DIRECT', 'DIRECT'], v: 10 }, { path: ['tv', 'Media', 'HK'], v: 60 }, { path: ['pc', 'Media', 'HK'], v: 20 }, { path: ['pc', 'Auto', 'JP'], v: 5 }, { path: ['x1', 'Auto', 'JP'], v: 3 }, { path: ['x2', 'Auto', 'JP'], v: 2 }] as { path: [string, string, string]; v: number }[];
  const f = buildFlow(items, 2);
  it('folds the tail without losing traffic', () => {
    expect(f.total).toBe(100); expect(f.layers[0].map((n) => [n.value, n.other, n.folded])).toEqual([[70, false, 0], [25, false, 0], [5, true, 2]]);
    for (const l of f.layers) expect(l.reduce((a, n) => a + n.value, 0)).toBe(100);
    expect(f.layers[1].some((n) => n.other)).toBe(false); // three names: folding one would hide it for nothing
  });
  it('selection narrows, toggles and restarts when paths never meet', () => {
    const [tv, pc] = f.layers[0]; const jp = f.layers[2].find((n) => n.key === 'JP')!; const media = f.layers[1][0]!;
    const s = toggle(f, toggle(f, {}, tv!), media); expect(selected(f, s).total).toBe(60); expect(selected(f, s).nodes.get(jp.id)).toBeUndefined();
    expect(toggle(f, s, tv!)).toEqual({ 1: media.id }); expect(toggle(f, { 0: tv!.id }, jp)).toEqual({ 2: jp.id });
    expect(f.paths.filter((p) => matches(p.ids, { 0: pc!.id })).length).toBe(2);
  });
  it('fits the axis, keeps label slots apart, ribbons fill their nodes', () => {
    const l = layout(f, 300, 8, 36);
    for (const col of l.layers) { col.forEach((p, i) => { expect(p.slotSize).toBeGreaterThanOrEqual(36); if (i) expect(p.slot).toBeGreaterThanOrEqual(col[i - 1]!.slot + col[i - 1]!.slotSize); }); const z = col.at(-1)!; expect(z.slot + z.slotSize).toBeLessThanOrEqual(300.01); }
    for (const p of l.layers[1]!) expect(l.links.filter((k) => k.b === p).reduce((a, k) => a + k.size, 0)).toBeCloseTo(p.size, 5);
    expect(layout(buildFlow([], 5), 300, 8, 36).links).toEqual([]);
  });
});
it('axis steps stay round in the unit of the largest value', () => { const G = 1024 ** 3; expect(axisStep(1.2 * G, 3)).toBe(0.5 * G); expect(axisStep(9 * G, 3)).toBe(5 * G); expect(axisStep(0, 3)).toBe(1); expect(axisStep(917 * 1024, 3)).toBe(0.5 * 1024 ** 2); });
it('a refresh replaces only today', () => {
  const d = (hours: HourRow[], cover: CoverRow[]) => ({ days: [], hours, cover, available: true }); const r = mergeToday(d([hr(today - H, 5), hr(today, 5)], [cv(today - H), cv(today, 10)]), d([hr(today, 9)], [cv(today, 20)]), now);
  expect(r.hours.map((h) => h.down)).toEqual([5, 9]); expect(r.cover.map((c) => c.secs)).toEqual([3600, 20]);
});
