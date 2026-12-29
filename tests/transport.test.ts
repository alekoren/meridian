import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpTransport, setPauseWhenHidden } from '@/api/client';
import Setup from '@/features/setup';
import { flushLogsForTest, ingestLog, useLogs } from '@/stores/logs';
import { applyConfig, buildPatch, usePending } from '@/stores/pending';
import { cleanBackends, connect, readUrlBackend, reconnect, removeBackend, saveBackend, useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';
import { useTraffic } from '@/stores/traffic';
import { axisStep } from '@/ui/charts';
import { useConfirm } from '@/ui/toast';

class Socket {
  static made: Socket[] = [];
  readyState = 0; closed = false; onopen?: () => void; onclose?: () => void; onmessage?: (e: { data: string }) => void;
  constructor(public url: string) { Socket.made.push(this); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
}
const sockets = (path: string) => Socket.made.filter((s) => new URL(s.url).pathname === path);
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
const core = (u: string) => json(u.endsWith('/version') ? { version: 'x' } : u.endsWith('/configs') ? { mode: 'rule' } : {});
const flush = () => vi.advanceTimersByTimeAsync(0);
let answer: (url: string, o: RequestInit) => Response | Promise<Response>; let asked: { path: string; auth?: string }[] = []; let sight = 'visible';
const versions = () => asked.filter((a) => a.path === '/version').length;
const look = (s: string) => { sight = s; document.dispatchEvent(new Event('visibilitychange')); };
const add = (secret = '') => saveBackend({ name: 'A', url: 'http://a:1', secret });

beforeEach(() => {
  vi.useFakeTimers(); Socket.made = []; asked = []; sight = 'visible'; answer = core;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => sight as DocumentVisibilityState);
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('fetch', async (u: string, o: RequestInit) => { asked.push({ path: new URL(u).pathname, auth: (o.headers as Record<string, string>).Authorization }); return answer(u, o); });
});
afterEach(async () => { for (const b of useSession.getState().backends) removeBackend(b.id); await connect(''); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); setPauseWhenHidden(() => false); });

describe('a space after the secret', () => {
  it('is dropped from saved entries and links, one in front stays', () => {
    expect(cleanBackends([{ id: 'a', url: 'http://h:1', name: 'h', secret: ' key \t' }])[0]!.secret).toBe(' key');
    expect(readUrlBackend('http://h:1/ui/?hostname=a&secret=key%20')!.secret).toBe('key');
    expect(readUrlBackend('http://h:1/ui/?hostname=a&token=key%20')!.secret).toBe('key');
    expect(readUrlBackend('http://h:1/ui/?secret=key%20')!.secret).toBe('key');
    expect(readUrlBackend('http://h:1/ui/?secret=%20')).toBeNull();
  });
});

describe('a lost link', () => {
  const lose = async () => { const id = add(); await connect(id); answer = () => { throw new TypeError('down'); }; await vi.advanceTimersByTimeAsync(60_000); expect(useSession.getState().status).toBe('lost'); return id; };
  it('is retried at once when the device wakes up or the network returns', async () => {
    for (const event of [() => dispatchEvent(new Event('online')), () => { look('hidden'); look('visible'); }]) {
      await lose(); answer = core; event(); await flush(); expect(useSession.getState().status).toBe('online');
    }
  });
  it('is not asked twice at the same time, nor from a hidden page', async () => {
    await lose(); asked = []; look('hidden'); dispatchEvent(new Event('online')); await flush(); expect(versions()).toBe(0);
    let go!: (r: Response) => void; answer = () => new Promise((ok) => { go = ok; });
    look('visible'); dispatchEvent(new Event('online')); look('visible'); await flush(); expect(versions()).toBe(1);
    answer = core; go(json({ version: 'x' })); await flush(); expect(useSession.getState().status).toBe('online');
    asked = []; dispatchEvent(new Event('online')); look('visible'); await flush(); expect(versions()).toBe(0);
  });
  it('a retry that already ran is not taken for a waiting one', async () => {
    await lose(); asked = []; answer = () => new Promise(() => {}); await vi.advanceTimersByTimeAsync(5000); const n = versions();
    if (!n) await vi.advanceTimersByTimeAsync(10_000); const before = versions(); dispatchEvent(new Event('online')); await flush(); expect(versions()).toBe(before);
  });
});

describe('connecting again to the same core', () => {
  const log = () => { ingestLog({ level: 'info', message: 'kept' }); flushLogsForTest(); };
  it('keeps what was collected and reads the config again', async () => {
    await connect(add()); log(); const { epoch } = useSession.getState();
    answer = (u) => (u.endsWith('/configs') ? json({ mode: 'global' }) : core(u)); reconnect(); await flush();
    expect(useSession.getState()).toMatchObject({ status: 'online', epoch: epoch + 1, configs: { mode: 'global' } }); expect(useLogs.getState().lines).toHaveLength(1);
    expect(sockets('/traffic').filter((s) => !s.closed)).toHaveLength(1);
  });
  it('starts afresh when the secret was changed', async () => {
    const id = add('old'); await connect(id); log(); saveBackend({ ...useSession.getState().backends[0]!, id, secret: 'new' }); asked = [];
    reconnect(); await flush(); expect(useLogs.getState().lines).toHaveLength(0); expect(asked[0]!.auth).toBe('Bearer new');
  });
  it('does not get stuck when pressed while a second connection to the same core is being made', async () => {
    const id = add(); await connect(id); const again = connect(id); reconnect(); await again; await flush(); expect(useSession.getState().status).toBe('online');
  });
  it('starts afresh when the address was changed', async () => {
    const id = add(); await connect(id); log(); saveBackend({ ...useSession.getState().backends[0]!, id, url: 'http://b:2' });
    reconnect(); await flush(); expect(useLogs.getState().lines).toHaveLength(0); expect(new URL(sockets('/traffic').at(-1)!.url).host).toBe('b:2');
  });
  it('an older attempt that fails later does not undo it', async () => {
    const id = add(); let fail!: (e: Error) => void; answer = () => new Promise((_, no) => { fail = no; });
    const first = connect(id); await flush(); answer = core; reconnect(); await flush(); fail(new TypeError('late')); await first; expect(useSession.getState().status).toBe('online');
  });
  it('does not get stuck when pressed before the first connection is ready', async () => {
    const first = connect(add()); reconnect(); await first; await flush(); expect(useSession.getState().status).toBe('online');
  });
});

describe('streams', () => {
  it('opened on a hidden page pause after a minute too', async () => {
    setPauseWhenHidden(() => true); sight = 'hidden'; const t = new HttpTransport({ id: 'a', name: '', url: 'http://a:1', secret: '' });
    t.stream('/logs', {}, () => {}); Socket.made[0]!.open(); await vi.advanceTimersByTimeAsync(59_000); expect(Socket.made[0]!.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(2000); expect(Socket.made[0]!.closed).toBe(true); look('visible'); expect(Socket.made).toHaveLength(2); t.dispose();
  });
  it('stuck in connecting are replaced after ten seconds, not before', async () => {
    const t = new HttpTransport({ id: 'a', name: '', url: 'http://a:1', secret: '' }); t.stream('/logs', {}, () => {});
    await vi.advanceTimersByTimeAsync(3000); t.reopenStreams(); expect(Socket.made).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(9000); t.reopenStreams(); expect(Socket.made).toHaveLength(2); expect(Socket.made[0]!.closed).toBe(true);
    t.reopenStreams(); expect(Socket.made).toHaveLength(2); t.dispose();
  });
});

it('a tun key that the core takes while switching TUN off is reported, and can be put back', async () => {
  let tun: object = { enable: true, stack: 'gVisor' };
  answer = (u, o) => { if (o.method === 'PATCH') { tun = { ...tun, ...(JSON.parse(o.body as string) as { tun: object }).tun, enable: false }; return new Response(null, { status: 204 }); } return u.endsWith('/configs') ? json({ mode: 'rule', tun }) : core(u); };
  await connect(add()); usePending.setState({ changes: {} }); expect(await applyConfig({ 'tun.stack': 'System' })).toEqual(['tun.enable']);
  const back = Object.fromEntries(Object.entries(usePending.getState().changes).map(([k, c]) => [k, c.from]));
  expect(buildPatch(useSession.getState().configs!, back)).toEqual({ tun: { enable: true, stack: 'gVisor' } });
});

it('traffic without usable numbers counts as zero', async () => {
  await connect(add()); const s = sockets('/traffic')[0]!; s.open(); for (const data of ['{}', '{"up":1e999,"down":"x"}', '{"up":5,"down":7}']) s.onmessage!({ data });
  expect(useTraffic.getState()).toMatchObject({ up: [0, 0, 5], down: [0, 0, 7], now: { up: 5, down: 7 } });
});
// On the old code this never ends: it must be the last thing to run against it.
it('the axis step ends for any number', () => { expect([NaN, Infinity, -1].map((x) => axisStep(x, 3))).toEqual([1, 1, 1]); });

describe('the setup screen', () => {
  let box: HTMLElement; let root: Root;
  const button = (name: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === name); const click = (name: string) => act(async () => { button(name)!.click(); await flush(); });
  const type = (i: number, v: string) => act(async () => { const el = box.querySelectorAll('input')[i]!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); });
  const send = () => act(async () => { box.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
  beforeEach(async () => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); useSettings.setState({ lang: 'en' }); box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
  afterEach(async () => { await act(async () => root.unmount()); box.remove(); });
  const open = () => act(async () => root.render(createElement(Setup)));
  it('lets the user back out of the form', async () => {
    await open(); expect(button('Cancel')).toBeUndefined(); await act(async () => { add(); }); expect(box.querySelector('form')).toBeNull();
    for (const way of ['Another core', 'Edit']) { await click(way); expect(box.querySelector('form')).not.toBeNull(); await click('Cancel'); expect(box.querySelector('form')).toBeNull(); }
  });
  it('returns to the list when the core fails after the check, with one entry and no space in its secret', async () => {
    add(); await open(); await click('Another core'); answer = (u) => (u.endsWith('/configs') ? json({}, 502) : core(u));
    await type(0, 'b:2'); await type(1, 'key '); await send();
    expect(box.querySelector('form')).toBeNull(); expect(box.querySelector('[role=alert]')).not.toBeNull(); expect(button('Edit')).toBeDefined();
    expect(useSession.getState().backends.map((b) => [b.url, b.secret])).toEqual([['http://a:1', ''], ['http://b:2', 'key']]); expect(asked[0]!.auth).toBe('Bearer key');
  });
  it('says what goes away with a removed core', async () => {
    add(); await open(); const ask = async (sync: boolean) => { useSettings.setState({ sync }); await act(async () => { box.querySelector<HTMLElement>('[aria-label="Delete: A"]')!.click(); }); const { req } = useConfirm.getState(); await act(async () => { req!.resolve(false); }); return req!.body!; };
    for (const sync of [true, false]) { const body = await ask(sync); expect(body).toContain('history can no longer be opened'); expect(body.includes('Device names')).toBe(!sync); }
    expect(useSession.getState().backends).toHaveLength(1);
  });
  it('does not connect after the form was left', async () => {
    add(); await open(); await click('Another core'); let go!: (r: Response) => void; answer = () => new Promise((ok) => { go = ok; });
    await type(0, 'b:2'); await send(); await click('Cancel'); await act(async () => { go(json({ version: 'x' })); await flush(); });
    expect(useSession.getState()).toMatchObject({ status: 'idle', activeId: null }); expect(useSession.getState().backends).toHaveLength(1);
  });
});
