import { describe, expect, it } from 'vitest';
import { defaultSettings } from '@/stores/settings';
import { merge, parseRemote, pickShared } from '@/stores/sync';

describe('settings sync', () => {
  it('ignores garbage and unknown keys from the core', () => {
    expect(parseRemote(null)).toBeNull();
    expect(parseRemote({ at: 'x', data: {} })).toBeNull();
    const r = parseRemote({ v: 1, at: 5, data: { testTimeout: 1, theme: 'dark', secret: 'x', deviceNames: { '192.0.2.1': 'TV' } } });
    expect(r?.data).toEqual({ testTimeout: 500, deviceNames: { '192.0.2.1': 'TV' } });
  });
  it('keeps names from both browsers, local wins on conflict', () => {
    const l = { ...pickShared(defaultSettings), deviceNames: { a: 'Phone', b: 'New' }, favorites: ['x'], testTimeout: 7000 };
    const m = merge(l, { deviceNames: { b: 'Old', c: 'TV' }, favorites: ['y', 'x'], testTimeout: 1000 });
    expect(m.deviceNames).toEqual({ a: 'Phone', b: 'New', c: 'TV' });
    expect(m.favorites).toEqual(['y', 'x']);
    expect(m.testTimeout).toBe(7000);
  });
});
