import { beforeEach, describe, expect, it } from 'vitest';
process.env.TZ = 'Asia/Yekaterinburg';
import type { Connection } from '@/api/types';
import { ingest, resetConnectionsForTest } from '@/stores/connections';
import { addBatch, type Batch, clearHistory, compactDay, dayKey, dayStart, type DayRow, type Delta, hourStart, type Lease, LEASE_TTL, MAX_GAP, newBuffer, OTHER_SITE, queryHistory, Recorder } from '@/stores/history';
import { useSession } from '@/stores/session';

const delta = (down: number, target = 'cdn.example.com', device = '192.168.1.2'): Delta => ({ c: { device, target, chains: ['HK', 'Auto', 'Media'], rule: 'RuleSet', rulePayload: 'media' }, up: 0, down });
const world = () => {
  let lease: Lease | null = null; const got: Batch[] = [];
  const tab = (id: string) => new Recorder(id, () => lease, (l) => { lease = l; }, (b) => got.push(b));
  return { tab, bytes: () => got.flatMap((b) => b.rows).reduce((a, r) => a + r.down, 0), secs: () => got.reduce((a, b) => a + b.secs, 0), lease: () => lease };
};
const T = new Date(2026, 11, 29, 12, 0, 0).getTime();

describe('recorder', () => {
  it('counts every second once in a single tab', () => {
    const w = world(); const a = w.tab('a');
    for (let i = 0; i <= 10; i++) { a.tick(T + i * 1000); a.add([delta(100)], T + i * 1000 + 300); }
    expect(w.bytes()).toBe(1100); expect(w.secs()).toBeCloseTo(10.3, 5);
  });
  it('two tabs do not double count, and closing the recorder loses nothing', () => {
    const w = world(); const a = w.tab('a'); const b = w.tab('b');
    for (let i = 0; i < 20; i++) { const t = T + i * 1000; if (i < 10) { a.tick(t); a.add([delta(100)], t + 100); } if (i === 10) a.release(t - 500); b.tick(t + 10); b.add([delta(100)], t + 110); }
    expect(w.bytes()).toBe(2000);
  });
  it('a crashed recorder is replaced and the wait is replayed', () => {
    const w = world(); const a = w.tab('a'); const b = w.tab('b');
    for (let i = 0; i < 30; i++) { const t = T + i * 1000; if (i < 10) { a.tick(t); a.add([delta(100)], t + 100); } b.tick(t + 10); b.add([delta(100)], t + 110); }
    expect(w.lease()!.id).toBe('b'); expect(Math.abs(w.bytes() - 3000)).toBeLessThanOrEqual(100);
  });
  it('two tabs claiming at the same moment leave one recorder', () => {
    let shared: Lease | null = null; const got: string[] = [];
    const tab = (id: string) => new Recorder(id, () => shared, (l) => { shared = l; }, (b) => got.push(...b.rows.map(() => id)));
    const a = tab('a'); const b = tab('b');
    a.add([delta(1)], T); shared = null; b.add([delta(1)], T + 5);
    for (let i = 1; i < 5; i++) { a.add([delta(1)], T + i * 1000); b.add([delta(1)], T + i * 1000 + 5); }
    expect(new Set(got)).toEqual(new Set(['b'])); expect(got.length).toBe(5);
  });
  it('bytes after a long sleep are dropped, whichever stream wakes first', () => {
    for (const first of ['tick', 'add'] as const) {
      const w = world(); const a = w.tab('a'); a.tick(T); a.add([delta(10)], T + 100); a.tick(T + 1000);
      const wake = T + 3 * 3600e3;
      if (first === 'tick') { a.tick(wake); a.add([delta(1e9)], wake + 200); } else { a.add([delta(1e9)], wake); a.tick(wake + 200); }
      a.add([delta(5)], wake + 1200); a.tick(wake + 1300);
      expect(w.bytes()).toBe(15); expect(w.secs()).toBeLessThan(5);
    }
  });
  it('a short stall is still recorded', () => {
    const w = world(); const a = w.tab('a'); a.tick(T); a.tick(T + 1000); a.tick(T + 31_000); a.add([delta(700)], T + 31_100);
    expect(MAX_GAP).toBeGreaterThan(30_000); expect(w.bytes()).toBe(700); expect(w.secs()).toBeCloseTo(31.1, 1);
  });
  it('a tab frozen while another recorded does not add that time again', () => {
    const w = world(); const a = w.tab('a'); const b = w.tab('b');
    for (let i = 0; i < 3; i++) { a.tick(T + i * 1000); a.add([delta(100)], T + i * 1000 + 50); b.tick(T + i * 1000 + 5); b.add([delta(100)], T + i * 1000 + 55); }
    for (let i = 3; i < 40; i++) { b.tick(T + i * 1000 + 5); b.add([delta(100)], T + i * 1000 + 55); }
    b.release(T + 39_500);
    a.tick(T + 40_000); a.add([delta(3700)], T + 40_050); a.tick(T + 41_000); a.add([delta(100)], T + 41_050);
    expect(w.bytes()).toBeLessThanOrEqual(4100); expect(w.bytes()).toBeGreaterThanOrEqual(3900);
  });
  it('lease of a clock set back does not block recording', () => {
    const w = world(); const a = w.tab('a'); a.tick(T + 3600e3); a.tick(T + 3601e3); const b = w.tab('b');
    b.tick(T); b.tick(T + 1000); b.add([delta(5)], T + 1100); expect(w.bytes()).toBe(5); expect(LEASE_TTL).toBeLessThan(3600e3);
  });
});

describe('buckets', () => {
  it('splits days at local midnight and keeps cores apart', () => {
    const b = newBuffer(); const mid = dayStart(T, 1);
    addBatch(b, 'x', { from: mid - 1000, to: mid - 1, rows: [delta(10)], secs: 1 }); addBatch(b, 'x', { from: mid, to: mid, rows: [delta(20)], secs: 1 }); addBatch(b, 'y', { from: mid, to: mid, rows: [delta(5)], secs: 1 });
    const d = [...b.days.values()].map((r) => [r.backend, r.day, r.down, r.site, r.node, r.group, r.rule]);
    expect(d).toEqual([['x', '2026-12-29', 10, 'example.com', 'HK', 'Media', 'RuleSet,media'], ['x', '2026-12-30', 20, 'example.com', 'HK', 'Media', 'RuleSet,media'], ['y', '2026-12-30', 5, 'example.com', 'HK', 'Media', 'RuleSet,media']]);
    expect([...b.cover.values()].map((c) => c.secs)).toEqual([1, 1, 1]);
  });
  it('hours follow local time in half-hour zones and in the repeated hour of a clock change', () => {
    const tz = process.env.TZ;
    try {
      process.env.TZ = 'Asia/Kolkata'; const t = new Date(2026, 0, 5, 0, 10).getTime(); expect(hourStart(t)).toBe(new Date(2026, 0, 5).getTime()); expect(dayKey(hourStart(t))).toBe('2026-01-05');
      process.env.TZ = 'Europe/Berlin'; const a = Date.UTC(2026, 9, 25, 0, 30); expect(hourStart(a + 3600e3) - hourStart(a)).toBe(3600e3);
      expect(dayStart(Date.UTC(2026, 9, 25, 12), 1) - dayStart(Date.UTC(2026, 9, 25, 12))).toBe(25 * 3600e3);
    } finally { process.env.TZ = tz; }
  });
  it('compaction keeps totals per device and exit', () => {
    const rows: DayRow[] = Array.from({ length: 5000 }, (_, i) => ({ backend: 'x', day: '2026-12-01', device: i % 2 ? 'a' : 'b', site: `10.0.${i >> 8}.${i & 255}`, node: 'HK', group: 'G', rule: 'Match', up: i, down: 1 }));
    const c = compactDay(rows, 100); const total = (l: DayRow[], d: string) => l.filter((r) => r.device === d).reduce((s, r) => s + r.up + r.down, 0);
    expect(c.length).toBe(102); expect(c.filter((r) => r.site === OTHER_SITE).length).toBe(2); expect(total(c, 'a')).toBe(total(rows, 'a')); expect(compactDay(c, 200)).toBe(c);
  });
});

describe('snapshots to history', () => {
  const conn = (id: string, download: number): Connection => ({ id, upload: 0, download, start: '2026-12-29T10:00:00+05:00', chains: ['HK', 'Media'], rule: 'Match', rulePayload: '', metadata: { network: 'tcp', type: 'Tun', sourceIP: '::ffff:192.168.1.2', destinationIP: '', sourcePort: '1', destinationPort: '443', host: 'www.example.com', sniffHost: '' } as Connection['metadata'] });
  const snap = (...c: Connection[]) => ({ downloadTotal: 0, uploadTotal: 0, memory: 0, connections: c.length ? c : null });
  const total = async () => (await queryHistory(T - 864e5)).days.reduce((a, r) => a + r.down, 0);
  beforeEach(async () => { resetConnectionsForTest(); localStorage.clear(); useSession.setState({ activeId: `t${Math.random()}` }); await clearHistory(); });
  it('ignores bytes from before the panel opened, counts new connections in full', async () => {
    ingest(snap(conn('a', 1e6)), T); ingest(snap(conn('a', 1e6 + 50), conn('b', 7)), T + 1000); ingest(snap(conn('a', 1e6 + 60), conn('b', 7)), T + 2000);
    expect(await total()).toBe(67); expect((await queryHistory(T - 864e5)).days[0]!.device).toBe('192.168.1.2');
  });
  it('a counter that goes down never subtracts or adds a spike', async () => {
    ingest(snap(conn('a', 100)), T); ingest(snap(conn('a', 150)), T + 1000); ingest(snap(conn('a', 20)), T + 2000); ingest(snap(conn('a', 30)), T + 3000);
    expect(await total()).toBe(60);
  });
  it('core restart keeps history and adds only new traffic', async () => {
    ingest(snap(conn('a', 100)), T); ingest(snap(conn('a', 400)), T + 1000); ingest(snap(), T + 2000); ingest(snap(conn('z', 40)), T + 3000);
    expect(await total()).toBe(340);
  });
});
