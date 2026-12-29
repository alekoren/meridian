import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bearer, type Backend, HttpTransport } from '@/api/client';
import { copyText } from '@/lib/format';
import { type Batch, type Lease, newBuffer, Recorder, readTails, saveTail } from '@/stores/history';
import { adoptBackends, cleanBackends, readUrlBackend, removeBackend, useSession } from '@/stores/session';
import { defaultSettings, fits, sanitize, trusted, useSettings } from '@/stores/settings';
import { adopt } from '@/stores/sync';

beforeEach(() => { localStorage.clear(); useSettings.setState(defaultSettings); });
afterEach(() => vi.restoreAllMocks());

describe('untrusted settings', () => {
  it('drops device names that are not text', () => {
    expect(sanitize({ deviceNames: { a: ' TV ', b: 5, c: { x: 1 }, d: '', e: 'x'.repeat(500) } }).deviceNames).toEqual({ a: 'TV', e: 'x'.repeat(80) });
  });
  it('does not touch prototypes', () => {
    const s = sanitize(JSON.parse('{"__proto__":{"viewOnly":true},"constructor":{"prototype":{"bad":1}},"deviceNames":{"__proto__":"x"},"ui":{"__proto__":{"bad":1}}}'));
    useSettings.getState().set(s); expect(({} as Record<string, unknown>).bad).toBeUndefined(); expect(useSettings.getState().viewOnly).toBe(false);
  });
  it('accepts a stored screen state only in the expected shape', () => {
    expect([fits('a', ''), fits(1, ''), fits(undefined, false), fits(true, false)]).toEqual([true, false, false, true]);
    expect([fits(['a'], []), fits([1], []), fits({}, []), fits(['a'], null), fits('a', null)]).toEqual([true, false, false, true, false]);
    expect([fits({ a: 10 }, {}), fits({ open: { id: 'x', desc: true } }, {}), fits({ a: null }, {}), fits({ a: 'x' }, {}), fits([], {})]).toEqual([true, true, false, false, false]);
  });
  it('falls back when a saved choice is not one of the known ones', () => {
    expect([trusted('week', 'day', ['hour', 'day']), trusted('hour', 'day', ['hour', 'day']), trusted(1, 'day'), trusted('any', 'day')]).toEqual(['day', 'hour', 'day', 'any']);
  });
  it('keeps only usable cores', () => {
    expect(cleanBackends([{ id: 'a', url: 'http://h:1', name: 5 }, { id: 'b', url: 'javascript:alert(1)' }, null, { url: 'http://x' }])).toEqual([{ id: 'a', url: 'http://h:1', name: 'http://h:1', secret: '' }]);
    expect(cleanBackends({})).toEqual([]);
  });
});

describe('two tabs', () => {
  const file = () => JSON.parse(localStorage.getItem('meridian:settings')!) as typeof defaultSettings;
  it('a change does not undo what another tab saved', () => {
    useSettings.getState().set({ theme: 'dark' });
    localStorage.setItem('meridian:settings', JSON.stringify({ ...file(), lang: 'en', ui: { 'logs.level': 'debug' } }));
    useSettings.getState().setUi('dev.sort', 'name'); useSettings.getState().set({ oled: true });
    expect(file()).toMatchObject({ theme: 'dark', lang: 'en', oled: true, ui: { 'logs.level': 'debug', 'dev.sort': 'name' } });
  });
  it('takes over settings of another tab without writing back or taking names of another core', () => {
    const write = vi.spyOn(Storage.prototype, 'setItem');
    adopt('meridian:settings', JSON.stringify({ viewOnly: true, deviceNames: { a: 'Other' }, ui: { x: 1 } }));
    expect(useSettings.getState()).toMatchObject({ viewOnly: true, deviceNames: {}, ui: {} });
    adopt('meridian:settings', '{broken'); adopt('meridian:core.other', JSON.stringify({ data: { deviceNames: { a: 'Other' } } }));
    expect(useSettings.getState().deviceNames).toEqual({}); expect(write).not.toHaveBeenCalled();
  });
  it('follows the list of cores and forgets a removed one', () => {
    const b = (id: string): Backend => ({ id, name: id, url: `http://${id}:1`, secret: '' });
    useSession.setState({ backends: [b('a')], activeId: 'a' });
    adoptBackends(JSON.stringify({ backends: [b('a'), b('b')], activeId: 'b' }));
    expect(useSession.getState().backends.map((x) => x.id)).toEqual(['a', 'b']); expect(useSession.getState().activeId).toBe('a');
    localStorage.setItem('meridian:core.b', '{}'); localStorage.setItem('meridian:pending.b', '{}'); removeBackend('b');
    expect(Object.keys(localStorage).filter((k) => k.endsWith('.b'))).toEqual([]);
    adoptBackends(JSON.stringify({ backends: [] })); expect(useSession.getState().activeId).toBeNull();
  });
});

describe('history between tabs', () => {
  it('two processes that see each other late still leave one recorder', () => {
    // Each tab reads its own write at once and the other tab's write 100 ms later.
    let log: { at: number; by: string; l: Lease }[] = []; let now = 0; const got: Batch[] = [];
    const tab = (id: string) => new Recorder(id, () => log.filter((x) => x.by === id || x.at + 100 <= now).at(-1)?.l ?? null, (l) => { log = [...log, { at: now, by: id, l }]; }, (b) => got.push(b));
    const c = tab('c'); const a = tab('a'); const b = tab('b');
    const at = (d: number, i: number, f: (n: number) => void) => { now = 1e6 + i * 1000 + d; f(now); };
    // `c` records first and closes after 5 s: both others hold the same seconds and claim within milliseconds.
    for (let i = 0; i <= 20; i++) {
      if (i <= 5) at(0, i, (n) => c.tick(n)); if (i === 5) at(200, i, (n) => c.release(n));
      at(500, i, (n) => a.tick(n)); at(503, i, (n) => b.tick(n)); at(510, i, (n) => a.add([], n)); at(513, i, (n) => b.add([], n));
    }
    const secs = got.reduce((s, x) => s + x.secs, 0); expect(secs).toBeGreaterThan(18.5); expect(secs).toBeLessThan(21.5);
  });
  it('the unsaved rest of a closing tab is kept, damaged leftovers are dropped', () => {
    const b = newBuffer(); b.cover.set('k', { backend: 'x', hour: 0, secs: 7 }); expect(saveTail(b, 't')).toBe(true); expect(saveTail(newBuffer(), 'u')).toBe(true);
    localStorage.setItem('meridian:tail.bad', '{'); localStorage.setItem('meridian:tail.odd', '{"at":1}');
    expect(readTails().map((t) => t.cover)).toEqual([[{ backend: 'x', hour: 0, secs: 7 }]]); expect(Object.keys(localStorage).length).toBe(1);
  });
});

describe('browser details', () => {
  it('sends a secret in Cyrillic as UTF-8 bytes', () => {
    const h = new Headers({ Authorization: bearer('пароль') }).get('Authorization')!;
    expect(new TextDecoder().decode(Uint8Array.from(h.slice(7), (c) => c.charCodeAt(0)))).toBe('пароль');
  });
  it('copies from inside the topmost dialog and gives focus back', async () => {
    document.body.innerHTML = '<dialog open></dialog><dialog open id="top"><button>x</button></dialog>'; const btn = document.querySelector('button')!; btn.focus();
    let host = ''; document.execCommand = () => { host = document.activeElement?.parentElement?.id ?? ''; return true; };
    expect(await copyText('a')).toBe(true); expect(host).toBe('top'); expect(document.activeElement).toBe(btn);
  });
});

describe('streams', () => {
  it('replaces sockets that look open but no longer deliver', () => {
    const made: Fake[] = [];
    class Fake { readyState = 1; onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: () => void; close = vi.fn(() => { this.readyState = 3; this.onclose?.(); }); constructor(public url: string) { made.push(this); } }
    vi.stubGlobal('WebSocket', Fake);
    const c = new HttpTransport({ id: 'a', name: 'a', url: 'http://h:1', secret: '' }); const got: unknown[] = [];
    const stop = c.stream('/traffic', {}, (m) => got.push(m));
    c.reopenStreams(); expect(made).toHaveLength(2); expect(made[0]!.close).toHaveBeenCalledOnce();
    made[0]!.onmessage?.({ data: '1' }); made[1]!.onmessage?.({ data: '2' }); expect(got).toEqual([2]);
    made[1]!.readyState = 0; c.reopenStreams(); expect(made).toHaveLength(2);
    stop(); made[1]!.readyState = 1; c.reopenStreams(); expect(made).toHaveLength(2); vi.unstubAllGlobals();
  });
});

describe('links with a core address', () => {
  const at = (h: string) => { const b = readUrlBackend(h); return b && [b.url, b.secret]; };
  it('reads the usual panel links', () => {
    expect(at('http://r:9090/ui/?hostname=10.0.0.1&port=9090&secret=s')).toEqual(['http://10.0.0.1:9090', 's']);
    expect(at('http://r:9090/ui/#/setup?hostname=10.0.0.1&port=9090&secret=s')).toEqual(['http://10.0.0.1:9090', 's']);
    expect(at('http://r:9090/ui/?host=10.0.0.1&port=9090')).toEqual(['http://10.0.0.1:9090', '']);
  });
  it('does not take a filter of our own screens for a core', () => {
    expect(at('http://r:9090/ui/#/connections?host=github.com')).toBeNull(); expect(at('http://r:9090/ui/#/diagnostics?host=github.com&device=tv')).toBeNull();
  });
  it('uses the page address when only the secret is given', () => {
    expect(at('http://r:9090/ui/?secret=s')).toEqual(['http://r:9090', 's']); expect(at('http://r:9090/ui/#/?secret=s')).toEqual(['http://r:9090', 's']); expect(at('http://r:9090/ui/')).toBeNull();
  });
});
