import { beforeEach, describe, expect, it } from 'vitest';
import { interfaceId, keepOrder, likelyOwner, mergeDevices, sitesOf, sortDevices } from '@/features/devices/model';
import { type Conn } from '@/stores/connections';
import { beginTick, deviceStats, endTick, resetDeviceStats, trackConn } from '@/stores/deviceStats';

const conn = (device: string, site: string, exit: string) => ({ device, site, exit, upSpeed: 1, downSpeed: 2, rule: 'Match', rulePayload: '' }) as Conn;
beforeEach(() => {
  resetDeviceStats(); beginTick(1000);
  trackConn(conn('192.168.1.20', 'a.com', 'DIRECT'), 0, 300, true, 1000);
  trackConn(conn('fd00::1', 'a.com', 'Video'), 100, 600, true, 1000);
  trackConn(conn('', 'b.com', 'REJECT'), 0, 0, true, 1000);
  endTick();
});
describe('devices', () => {
  it('merges addresses with one name and shows shares', () => {
    const d = mergeDevices(deviceStats(), { '192.168.1.20': 'Phone', 'fd00::1': 'Phone', '192.168.1.99': 'TV' }, 'Router');
    expect(d.map((x) => [x.name, x.active, x.down]).sort()).toEqual([['Phone', 2, 900], ['Router', 1, 0], ['TV', 0, 0]]);
    const phone = d.find((x) => x.name === 'Phone')!;
    expect(phone.ips).toEqual(['192.168.1.20', 'fd00::1']); expect(phone.exits.map((e) => [e.exit, e.share])).toEqual([['Video', 0.7], ['DIRECT', 0.3]]);
    expect(d.find((x) => x.router)!.exits[0]).toMatchObject({ exit: 'REJECT', share: 1 });
    expect(sortDevices(d, 'traffic')[0]!.name).toBe('Phone');
  });
  it('merges sites and narrows by exit', () => {
    expect(sitesOf(deviceStats(), ['192.168.1.20', 'fd00::1'])).toMatchObject([{ site: 'a.com', down: 900, count: 2, exits: ['DIRECT', 'Video'] }]);
    expect(sitesOf(deviceStats(), ['192.168.1.20', 'fd00::1'], 'DIRECT')).toMatchObject([{ down: 300, count: 1 }]);
  });
  it('bounds memory but keeps totals', () => {
    beginTick(2000); for (let i = 0; i < 2000; i++) trackConn(conn('x', `s${i}.com`, 'DIRECT'), 0, 1, true, 2000); endTick();
    const s = deviceStats().get('x')!; expect(s.pairs.size).toBeLessThanOrEqual(600); expect(s.trimmed).toBe(true); expect(s.exits.get('DIRECT')).toMatchObject({ count: 2000, down: 2000 });
  });
  it('recognises a changed prefix by the address ending', () => {
    expect(interfaceId('2001:db8::1:2')).toBe('0:0:1:2');
    expect(likelyOwner('2001:db8:2::a1b2:c3d4:e5f6:0789', { '2001:db8:1:0:a1b2:c3d4:e5f6:789': 'Phone' })).toBe('Phone');
    expect(likelyOwner('192.168.1.2', { '192.168.1.3': 'x' })).toBeUndefined();
  });
  it('keeps order', () => { expect(keepOrder(['b', 'a'], ['a', 'c', 'b'], (x) => x)).toEqual(['b', 'a', 'c']); });
});
