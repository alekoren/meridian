import { beforeEach, describe, expect, it } from 'vitest';
import { addFailure, causeOf, type Failure, parseFlow, repeatKey } from '@/stores/logParse';
import { clearLogs, flushLogsForTest as flush, ingestLog, pauseLogs, useFailures, useLogs } from '@/stores/logs';
import { useSettings } from '@/stores/settings';

describe('parseFlow', () => {
  it('reads matched, unmatched and global lines', () => {
    expect(parseFlow('[TCP] 192.168.1.20:51544 --> video.example.com:443 match RuleSet(streaming) using Streaming[Node A]')).toEqual({ net: 'TCP', src: '192.168.1.20', host: 'video.example.com', port: '443', rule: 'RuleSet', payload: 'streaming', group: 'Streaming', node: 'Node A' });
    expect(parseFlow('[UDP] [fd00::2]:5 --> [2001:db8::1]:443 match Match using Final[[SS] x]')).toMatchObject({ src: 'fd00::2', host: '2001:db8::1', port: '443', rule: 'Match', group: 'Final', node: '[SS] x' });
    expect(parseFlow("[TCP] 1.1.1.1:5 --> a.b:80 doesn't match any rule using DIRECT")).toMatchObject({ rule: '', group: 'DIRECT', node: 'DIRECT' });
    expect(parseFlow('[TCP] 1.1.1.1:5(curl) --> a.b:80 using GLOBAL')).toMatchObject({ src: '1.1.1.1', host: 'a.b', group: 'GLOBAL' });
    expect(parseFlow('[TCP] 1.1.1.1:5 --> a.b:443 match AND((Network,tcp) && (DstPort,443)) using X[y]')).toMatchObject({ rule: 'AND', payload: '(Network,tcp) && (DstPort,443)' });
  });
  it('reads dial errors with spaces in names', () => {
    expect(parseFlow('[TCP] dial 🎬 My group (match RuleSet/streaming) 192.168.1.20:51544 --> video.example.com:443 error: i/o timeout')).toMatchObject({ group: '🎬 My group', rule: 'RuleSet', payload: 'streaming', src: '192.168.1.20', host: 'video.example.com', error: 'i/o timeout' });
    expect(parseFlow('[UDP] dial GLOBAL 1.1.1.1:5 --> a.b:443 error: x: y')).toMatchObject({ group: 'GLOBAL', rule: '', error: 'x: y' });
    expect(parseFlow('[TCP] dial A (match Match/) 1.1.1.1:5 --> a.b:443 error: z')).toMatchObject({ rule: 'Match', payload: '' });
  });
  it('ignores other lines', () => { for (const x of ['', 'Start initial provider x', '[DNS] resolve a.b', '[TCP] broken']) expect(parseFlow(x)).toBeNull(); });
});
it('names causes', () => {
  expect(causeOf('i/o timeout')).toBe('timeout'); expect(causeOf('n1.vpn.example:443 connect error: i/o timeout')).toBe('node'); expect(causeOf('n1.vpn.example:443 i/o timeout', 'a.b')).toBe('node'); expect(causeOf('connect: connection refused')).toBe('refused');
  expect(causeOf('lookup a.b: no such host')).toBe('dns'); expect(causeOf('read: connection reset by peer')).toBe('reset'); expect(causeOf('EOF')).toBe('reset'); expect(causeOf('x509: certificate expired')).toBe('tls'); expect(causeOf('network is unreachable')).toBe('unreachable'); expect(causeOf('weird')).toBe('other');
});
it('takes no cause from a server name', () => {
  expect(causeOf('nl-tls.acme.example:443 connect error: dial tcp 1.2.3.4:443: i/o timeout')).toBe('node'); expect(causeOf('authentication.acme.example:443 connect error: connection refused')).toBe('node');
  expect(causeOf('lookup nl-tls.acme.example: no such host')).toBe('dns'); expect(causeOf('nl.acme.example:443 connect error: remote error: tls: handshake failure')).toBe('tls');
});
it('reads a source with a program name', () => {
  for (const src of ['127.0.0.1:44610(python3.14, uid=2000)', '[::1]:5(a b (c), uid=1)', '127.0.0.1:5(uid=9)']) for (const [group, match] of [['My (x) Group', ' (match DomainSuffix/dead.example)'], ['A x(b)', '']])
    expect(parseFlow(`[TCP] dial ${group}${match} ${src} --> dead.example:443 error: x`)).toMatchObject({ group, src: src.startsWith('[') ? '::1' : '127.0.0.1', host: 'dead.example', rule: match ? 'DomainSuffix' : '', payload: match ? 'dead.example' : '' });
});
it('counts parallel connections once each, whatever the order of their attempts', () => {
  for (const app of ['', '(curl, uid=1000)']) for (const mixed of [true, false]) {
    const m = new Map<string, Failure>(); let at = 0;
    for (let i = 0; i < 30; i++) addFailure(m, `[TCP] dial A (match Match/) 192.168.1.5:${5000 + (mixed ? i % 3 : Math.floor(i / 10))}${app} --> a.b:443 error: x`, (at += 200));
    expect([...m.values()][0]).toMatchObject({ count: 3, devices: { '192.168.1.5': 3 } });
    addFailure(m, `[TCP] dial A (match Match/) 192.168.1.5:5000${app} --> a.b:443 error: x`, at + 10_000); expect([...m.values()][0]!.count).toBe(4);
  }
});
it('remembers a limited number of connections', () => { const m = new Map<string, Failure>(); for (let i = 0; i < 1000; i++) addFailure(m, `[TCP] dial A (match Match/) 1.1.1.1:${i} --> a.b:443 error: x`, 1); expect([...m.values()][0]!.count).toBe(1000); expect([...m.values()][0]!.tries.size).toBeLessThanOrEqual(200); });
it('repeatKey ignores only the source port', () => {
  expect(repeatKey('[TCP] 1.1.1.1:50 --> a.b:443 x')).toBe(repeatKey('[TCP] 1.1.1.1:51 --> a.b:443 x')); expect(repeatKey('[TCP] 1.1.1.1:50 --> a.b:443')).not.toBe(repeatKey('[TCP] 1.1.1.1:50 --> a.b:80'));
  expect(repeatKey('[TCP] [fd00::1]:50 --> a.b:443')).toBe(repeatKey('[TCP] [fd00::1]:51 --> a.b:443'));
});
describe('failures', () => {
  it('groups by host, separates blocked, caps memory', () => {
    const m = new Map<string, Failure>();
    addFailure(m, '[TCP] dial A (match Match/) 1.1.1.1:5 --> a.b:443 error: i/o timeout', 1); addFailure(m, '[TCP] dial A (match Match/) 1.1.1.2:5 --> a.b:443 error: connection refused', 2);
    addFailure(m, '[TCP] 1.1.1.1:5 --> ads.x:443 match RuleSet(ads) using REJECT', 3); expect(addFailure(m, '[TCP] 1.1.1.1:5 --> ok.x:443 match Match using A[n]', 4)).toBe(false);
    expect([...m.values()].map((f) => [f.host, f.count, f.blocked, f.cause])).toEqual([['a.b', 2, false, 'refused'], ['ads.x', 1, true, 'reject']]); expect(m.get('e|a.b')!.devices).toEqual({ '1.1.1.1': 1, '1.1.1.2': 1 });
    for (let i = 0; i < 1000; i++) addFailure(m, `[TCP] 1.1.1.1:5 --> h${i}.x:443 match RuleSet(ads) using REJECT`, 5);
    expect(m.size).toBe(301); expect(m.has('e|a.b')).toBe(true);
  });
});
it('counts the core retrying one connection once', () => {
  const m = new Map<string, Failure>(); const say = (port: number, at: number) => addFailure(m, `[TCP] dial GLOBAL 127.0.0.1:${port} --> a.b:443 error: 127.0.0.1:1 connect error: refused`, at);
  for (let i = 0; i < 10; i++) say(52914, i * 300); expect(m.get('e|a.b')).toMatchObject({ count: 1, last: 2700, cause: 'node', devices: { '127.0.0.1': 1 } });
  say(52915, 3000); say(52915, 60000); expect(m.get('e|a.b')!.count).toBe(3);
});
describe('log store', () => {
  beforeEach(() => { useLogs.setState({ level: 'info', paused: false }); clearLogs(); useSettings.setState({ logLimit: 100 }); });
  const put = (n: number, level = 'info') => { for (let i = 0; i < n; i++) ingestLog({ level: level as 'info', message: `line ${i}`, time: '10:00:00' }); };
  it('keeps the limit and maps warn', () => { put(250); put(1, 'warn'); flush(); const { lines } = useLogs.getState(); expect(lines).toHaveLength(100); expect(lines.at(-1)!.level).toBe('warning'); });
  it('loses nothing during a pause longer than the limit', () => {
    put(50); flush(); pauseLogs(true); put(700); flush(); expect(useLogs.getState()).toMatchObject({ behind: 700, dropped: 0 }); expect(useLogs.getState().lines).toHaveLength(50);
    pauseLogs(false); const { lines, behind } = useLogs.getState(); expect(behind).toBe(0); expect(lines.length).toBeGreaterThanOrEqual(700); const ids = lines.slice(-700).map((l) => l.id); expect(ids.at(-1)! - ids[0]!).toBe(699);
  });
  it('drops lines below the level but still sees failures', () => { useLogs.setState({ level: 'error' }); ingestLog({ level: 'info', message: '[TCP] 1.1.1.1:5 --> blocked.x:443 match RuleSet(ads) using REJECT' }); flush(); expect(useLogs.getState().lines).toHaveLength(0); expect(useFailures.getState().items[0]!.host).toBe('blocked.x'); });
  it('survives 200 lines a second for a minute quickly', () => { useSettings.setState({ logLimit: 2000 }); const t = performance.now(); for (let i = 0; i < 240; i++) { put(50); flush(); } expect(performance.now() - t).toBeLessThan(1500); expect(useLogs.getState().lines).toHaveLength(2000); });
});
describe('routes seen in the log', () => {
  it('keeps the latest route per device, without failures', async () => {
    const { ingestLog, routesOf } = await import('@/stores/logs'); const say = (message: string, at: number) => ingestLog({ level: 'info', message, time: '' }, at);
    say('[TCP] 192.168.1.2:1000 --> short.example.org:443 match RuleSet(local) using Backup[Test B]', 1); say('[TCP] 192.168.1.2:1001 --> short.example.org:443 match RuleSet(local) using Main[DIRECT]', 2); say('[TCP] 192.168.1.3:1 --> short.example.org:443 match Match using Auto[X]', 3);
    say('[TCP] dial Auto (match Match/) 192.168.1.9:1 --> short.example.org:443 error: i/o timeout', 4);
    expect(routesOf('short.example.org').map((r) => [r.src, r.group, r.node, r.at])).toEqual([['192.168.1.3', 'Auto', 'X', 3], ['192.168.1.2', 'Main', 'DIRECT', 2]]);
  });
});
