import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { Connection } from '@/api/types';
import { compileFilter } from '@/app/hooks';
import { connsToCsv, groupConns, haystack, holdOrder, matcher, rawConn, resolvedLate, rulePayloadFor, sortConns, yamlRule } from '@/features/connections/model';
import { closeConnections, type Conn, exitOf, ingest, resetConnectionsForTest, openNow, setPaused, useConnections } from '@/stores/connections';
import { deviceStats, speedSeries } from '@/stores/deviceStats';

const raw = (id: string, o: Partial<Connection> & { m?: Partial<Connection['metadata']> } = {}): Connection => {
  const { m, ...rest } = o;
  return { id, upload: 0, download: 0, start: '2026-12-29T10:00:00Z', chains: ['Node A', 'Auto', 'Streaming'], rule: 'RuleSet', rulePayload: 'video', ...rest,
    metadata: { network: 'tcp', type: 'TProxy', sourceIP: '192.168.1.20', destinationIP: '', sourceGeoIP: null, destinationGeoIP: null, sourceIPASN: '', destinationIPASN: '', sourcePort: '5000', destinationPort: '443', inboundIP: '', inboundPort: '', inboundName: '', inboundUser: '', host: 'a.example.com', dnsMode: 'normal', uid: 0, process: '', processPath: '', specialProxy: '', specialRules: '', sniffHost: '', remoteDestination: '', dscp: 0, ...m } as Connection['metadata'] };
};
const snap = (...connections: Connection[]) => ({ connections, uploadTotal: 0, downloadTotal: 0, memory: 0 });
const S = useConnections.getState;
const name = (ip: string) => ip;
const none = { device: '', net: '', via: '', rule: '', host: '', state: '' };
beforeEach(() => { resetConnectionsForTest(); vi.restoreAllMocks(); });

describe('ingest', () => {
  it('does not count bytes sent before the panel was opened', () => {
    ingest(snap(raw('1', { download: 5000 })), 1000);
    expect(deviceStats().get('192.168.1.20')!.down).toBe(0);
    ingest(snap(raw('1', { download: 7000 }), raw('2', { download: 300 })), 3000);
    expect(S().active.map((c) => c.downSpeed)).toEqual([1000, 150]);
    expect(deviceStats().get('192.168.1.20')).toMatchObject({ down: 2300, active: 2, count: 2 });
    expect(speedSeries(['192.168.1.20']).down).toEqual([0, 1150]);
  });
  it('shows no invented peak when a late snapshot is followed closely by the next one', () => {
    const at = [1000, 2000, 3950, 4000, 5000]; const speeds = at.map((now, i) => { ingest(snap(raw('1', { download: i * 1e6 })), now); return S().active[0]!.downSpeed; });
    expect(Math.max(...speeds)).toBe(1e6); expect(speeds.at(-1)).toBe(1e6);
  });
  it('keeps the same object for idle connections and tracks silence', () => {
    ingest(snap(raw('1')), 1000); ingest(snap(raw('1')), 2000); const a = S().active[0]; ingest(snap(raw('1')), 3000);
    expect(S().active[0]).toBe(a); expect(a!.lastData).toBe(1000);
  });
  it('freezes the view on pause and keeps collecting', () => {
    ingest(snap(raw('1')), 1000); setPaused(true); const { active, closed } = S();
    ingest(snap(raw('2')), 2000);
    expect(S().active).toBe(active); expect(S().closed).toBe(closed); expect(S()).toMatchObject({ behind: 2, behindOpened: 1, at: 1000 });
    ingest(snap(raw('2'), raw('3'))); expect(S().active).toHaveLength(1); expect(openNow()).toBe(2);
    setPaused(false);
    expect(S().active[0]!.id).toBe('2'); expect(S().closed[0]!.id).toBe('1');
  });
  it('merges mapped, loopback and inner sources', () => {
    ingest(snap(raw('1', { m: { sourceIP: '::ffff:192.168.1.20' } }), raw('2', { m: { sourceIP: '127.0.0.1' } }), raw('3', { m: { type: 'Inner' } }), raw('4', { m: { sourceIP: '::1' } })), 1000);
    expect(S().active.map((c) => c.device)).toEqual(['192.168.1.20', '', '', '']);
  });
  it('names the exit', () => { expect([['DIRECT', 'Final'], ['REJECT-DROP'], ['COMPATIBLE', 'X'], ['N', 'G'], []].map(exitOf)).toEqual(['DIRECT', 'REJECT', 'DIRECT', 'G', '']); });
});

describe('closing', () => {
  it('closes only the given ids, at most 8 at once, and reports failures', async () => {
    ingest(snap(...Array.from({ length: 40 }, (_, i) => raw(String(i)))), 1000);
    let now = 0; let peak = 0; const all = vi.spyOn(api, 'closeAllConnections');
    vi.spyOn(api, 'closeConnection').mockImplementation(async (id) => { peak = Math.max(peak, ++now); await new Promise((r) => setTimeout(r)); now--; if (id === '3') throw new ApiError('http', 'boom', 500); });
    expect(await closeConnections([...Array.from({ length: 30 }, (_, i) => String(i)), 'already-gone'])).toEqual({ done: 30, failed: 1, error: 'boom' });
    expect(peak).toBe(8); expect(all).not.toHaveBeenCalled();
  });
  it('stops when the core is unreachable', async () => {
    ingest(snap(...Array.from({ length: 40 }, (_, i) => raw(String(i)))), 1000);
    const one = vi.spyOn(api, 'closeConnection').mockRejectedValue(new ApiError('network', 'down'));
    expect((await closeConnections(S().active.map((c) => c.id))).failed).toBe(40);
    expect(one.mock.calls.length).toBeLessThanOrEqual(8);
  });
});

describe('filters', () => {
  const pick = (f: Partial<typeof none>, names = {}) => S().active.filter(matcher({ ...none, ...f }, names, 1000)).map((c) => c.id).join();
  beforeEach(() => ingest(snap(
    raw('1'), raw('2', { m: { sourceIP: 'fd00::5', network: 'udp', host: 'notexample.com' }, chains: ['DIRECT'], rule: 'Match', rulePayload: '' }),
    raw('3', { m: { type: 'Inner', host: '', destinationIP: '1.1.1.1' } }), raw('4', { m: { sourceIP: '192.168.1.30', process: 'curl' }, rule: 'DomainSuffix', rulePayload: 'example.com' })), 1000));
  it('device by address, by name, by any address of a named device, router', () => {
    const names = { 'fd00::5': 'Phone', '192.168.1.20': 'Phone' };
    expect([pick({ device: '192.168.1.20' }), pick({ device: 'Phone' }, names), pick({ device: 'fd00::5' }, names), pick({ device: 'core' })]).toEqual(['1', '1,2', '1,2', '3']);
  });
  it('exit, rule, host, network', () => {
    expect([pick({ via: 'Auto' }), pick({ via: '-DIRECT' }), pick({ rule: 'DOMAIN-SUFFIX,example.com' }), pick({ rule: 'Match' }), pick({ host: 'example.com' }), pick({ host: '1.1.1.1' }), pick({ net: 'udp' })]).toEqual(['1,3,4', '1,3,4', '4', '2', '1,4', '3', '2']);
  });
  it('searches device names, processes and nodes', () => {
    const hay = haystack((ip) => (ip === '192.168.1.20' ? 'Ноутбук' : ip)); const q = (s: string) => S().active.filter((c) => compileFilter(s).test(hay(c))).map((c) => c.id).join();
    expect([q('ноутбук'), q('CURL'), q('node -curl'), q('1.1.1.1')]).toEqual(['1', '4', '1,3', '3']);
  });
});

describe('order and groups', () => {
  const at = (id: string, sec: number, o = {}) => raw(id, { start: `2026-12-29T10:00:${sec}Z`, ...o });
  it('age ascending = newest first; ties are stable', () => {
    ingest(snap(at('b', 10), at('a', 10), at('c', 30)), 1000);
    expect(sortConns(S().active, { key: 'age', desc: false }, name).map((c) => c.id).join('')).toBe('cab');
    expect(sortConns(S().active, { key: 'age', desc: true }, name).map((c) => c.id).join('')).toBe('abc');
  });
  it('holds places: gone rows stay marked, new ones are counted', () => {
    ingest(snap(at('a', 10), at('b', 20)), 1000); const prev = sortConns(S().active, { key: 'age', desc: false }, name);
    ingest(snap(at('b', 20), at('c', 30)), 2000); const next = S().active;
    const h = holdOrder(prev, next, new Map(next.map((c) => [c.id, c])), 2000);
    expect(h.fresh).toBe(1); expect(h.rows.map((c) => [c.id, !!c.closedAt])).toEqual([['b', false], ['a', true]]);
  });
  it('groups with totals and keeps a held group order', () => {
    ingest(snap(raw('1', { download: 10 }), raw('2', { download: 5 }), raw('3', { download: 100, chains: ['Z'] })), 1000);
    const g = (order?: string[]) => groupConns(S().active, 'node', name, { key: 'download', desc: true }, false, order).map((x) => [x.key, x.count, x.download]);
    expect(g()).toEqual([['Z', 1, 100], ['Node A', 2, 15]]); expect(g(['Node A', 'Z'])[0]![0]).toBe('Node A');
  });
});

describe('export and rules', () => {
  const one = (m: Partial<Connection['metadata']>): Conn => { resetConnectionsForTest(); ingest(snap(raw('1', { m })), 1000); return S().active[0]!; };
  it('exports raw data without computed fields', () => {
    const c = one({}); expect(rawConn(c)).toEqual(raw('1'));
    expect(connsToCsv([c], () => '=cmd()')).toContain(`'=cmd()`);
  });
  it('builds payloads', () => {
    const c = one({ host: 'CDN.Shop.co.uk', destinationIP: '::ffff:203.0.113.7', process: 'curl' });
    expect((['DOMAIN', 'DOMAIN-SUFFIX', 'IP-CIDR', 'SRC-IP-CIDR', 'PROCESS-NAME'] as const).map((k) => rulePayloadFor(c, k))).toEqual(['cdn.shop.co.uk', 'shop.co.uk', '203.0.113.7/32', '192.168.1.20/32', 'curl']);
    // The core splits rules at commas: such a line would make it refuse the config.
    ingest(snap(raw('1', { m: { process: 'My, App.exe' } }))); expect(rulePayloadFor(S().active[0]!, 'PROCESS-NAME')).toBe('');
    expect(rulePayloadFor(one({ host: '', destinationIP: '2001:db8::1' }), 'IP-CIDR')).toBe('2001:db8::1/128');
    expect(rulePayloadFor(one({ destinationIP: '198.18.0.9' }), 'IP-CIDR')).toBe('');
    expect(rulePayloadFor(one({ host: '1.2.3.4' }), 'DOMAIN')).toBe('');
  });
  it('writes YAML', () => {
    expect(yamlRule('IP-CIDR', '1.2.3.4/32', '🇳🇱 Видео')).toBe('- IP-CIDR,1.2.3.4/32,🇳🇱 Видео,no-resolve');
    expect(yamlRule('IP-CIDR', '1.2.3.4/32', 'G', '192.168.1.2/32')).toBe('- AND,((SRC-IP-CIDR,192.168.1.2/32),(IP-CIDR,1.2.3.4/32,no-resolve)),G');
    expect(yamlRule('DOMAIN', 'a.b', "It's: x")).toBe("- 'DOMAIN,a.b,It''s: x'");
    expect(yamlRule('IP-CIDR', '2001:db8::1/128', 'DIRECT')).toBe('- IP-CIDR,2001:db8::1/128,DIRECT,no-resolve');
  });
});

describe('rule from a connection', () => {
  const conn = (m: Partial<Connection['metadata']>) => { resetConnectionsForTest(); ingest(snap(raw('1', { m })), 1000); return S().active[0]!; };
  it('uses the sniffed name, which is what the core compares', () => {
    const c = conn({ host: 'front.example.org', sniffHost: 'video.example.com' });
    expect([rulePayloadFor(c, 'DOMAIN'), rulePayloadFor(c, 'DOMAIN-SUFFIX')]).toEqual(['video.example.com', 'example.com']);
    expect(rulePayloadFor(conn({ host: '203.0.113.7', sniffHost: 'video.example.com' }), 'IP-CIDR')).toBe('203.0.113.7/32');
  });
  it('knows when an IP rule at the top cannot match', () => {
    const late = (host: string, dnsMode: string) => resolvedLate(conn({ host, dnsMode, destinationIP: '203.0.113.7' } as Partial<Connection['metadata']>));
    expect([late('a.example.com', 'normal'), late('a.example.com', 'fake-ip'), late('a.example.com', 'redir-host'), late('a.example.com', 'hosts'), late('', 'normal'), late('203.0.113.7', 'normal')]).toEqual([true, true, false, false, false, false]);
  });
});
