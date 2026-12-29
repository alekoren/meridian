import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conn } from '@/stores/connections';
import { rulePayloadFor } from '@/features/connections/model';
import { readJson, removeKey, writeJson } from '@/lib/storage';
import { boot, useSession } from '@/stores/session';
import { dismissConfirm, useConfirm } from '@/ui/toast';

const HOME = { id: 'home', name: 'Home', url: 'http://192.168.1.1:9090', secret: 'right' };
const core = () => useSession.getState().backends.find((b) => b.id === 'home');
const open = (link: string) => history.replaceState(null, '', link);
/** What each request carried: [address, secret]. */
let sent: [string, string][] = [];
/** The core at HOME accepts only `accepts`; null = it does not answer. */
let accepts: string | null = 'right';
beforeEach(() => {
  sent = []; accepts = 'right'; localStorage.clear(); useConfirm.setState({ req: null });
  useSession.setState({ backends: [HOME], activeId: 'home', status: 'idle', error: null, epoch: 0 });
  vi.stubGlobal('WebSocket', class { readyState = 0; close() {} });
  vi.stubGlobal('fetch', async (url: string, o: { headers: Record<string, string> }) => {
    const secret = (o.headers.Authorization ?? '').replace('Bearer ', ''); sent.push([new URL(url).origin, secret]);
    if (accepts === null) throw new TypeError('Failed to fetch');
    const ok = !url.startsWith(HOME.url) || secret === accepts;
    return new Response(ok ? JSON.stringify({ version: 'v1', mode: 'rule' }) : '{"message":"Unauthorized"}', { status: ok ? 200 : 401 });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); open('/'); });

describe('login by link', () => {
  it('without a secret keeps the saved one', async () => {
    open('/?hostname=192.168.1.1&port=9090'); await boot();
    expect(core()?.secret).toBe('right'); expect(useSession.getState().status).toBe('online');
  });
  it('with a wrong secret keeps the saved one', async () => {
    open('/?hostname=192.168.1.1&port=9090&secret=wrong'); await boot();
    expect(core()?.secret).toBe('right'); expect(useSession.getState().status).toBe('online'); expect(location.search).toBe('');
  });
  it('replaces the secret once the core accepts the new one', async () => {
    accepts = 'new'; open('/?hostname=192.168.1.1&port=9090&secret=new'); await boot();
    expect(core()?.secret).toBe('new'); expect(useSession.getState().status).toBe('online');
  });
  it('keeps the saved secret while the core does not answer', async () => {
    accepts = null; open('/?hostname=192.168.1.1&port=9090&secret=x'); await boot(); expect(core()?.secret).toBe('right');
  });
  it('to an unknown core asks first, and a refusal opens the saved one', async () => {
    open('/?hostname=panel.example.net&port=443&https=1&secret=x&label=Home'); const done = boot();
    await vi.waitFor(() => expect(useConfirm.getState().req).not.toBeNull());
    dismissConfirm(); // the first render of the panel and the change of section after the link must not answer for the user
    expect(useConfirm.getState().req!.body).toContain('https://panel.example.net'); expect(sent).toEqual([]);
    useConfirm.getState().req!.resolve(false); await done;
    expect(useSession.getState().backends).toEqual([HOME]); expect(useSession.getState().activeId).toBe('home'); expect(sent.every(([to]) => to === HOME.url)).toBe(true);
  });
  it('to an unknown core works after consent and never carries the saved secret', async () => {
    open('/?hostname=panel.example.net&port=443&https=1'); const done = boot();
    await vi.waitFor(() => expect(useConfirm.getState().req).not.toBeNull());
    useConfirm.getState().req!.resolve(true); await done;
    expect(useSession.getState().backends).toHaveLength(2); expect(sent.map(([, s]) => s)).not.toContain('right');
  });
  it('in a tab where the panel already runs is taken too, and leaves no secret in the address', async () => {
    open('/'); await boot(); accepts = 'new'; open('/#/setup?hostname=192.168.1.1&port=9090&secret=new'); dispatchEvent(new Event('hashchange'));
    await vi.waitFor(() => expect(core()?.secret).toBe('new')); expect(location.href).not.toContain('new');
  });
  it('needs no question on a new browser or for the address the panel is opened from', async () => {
    open('/?secret=x'); await boot(); expect(useConfirm.getState().req).toBeNull(); expect(useSession.getState().backends).toHaveLength(2);
    useSession.setState({ backends: [], activeId: null }); open('/?hostname=192.168.1.1&port=9090&secret=right'); await boot();
    expect(useConfirm.getState().req).toBeNull(); expect(useSession.getState().status).toBe('online');
  });
});

it('when the browser storage is full, the newest value wins over the old stored one', () => {
  writeJson('k', 'old'); const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
  writeJson('k', 'new'); expect(readJson('k', '')).toBe('new');
  full.mockRestore(); localStorage.setItem('meridian:other', '1'); writeJson('k', 'newer'); localStorage.setItem('meridian:k', '"tab"'); expect(readJson('k', '')).toBe('tab');
  removeKey('k'); expect(readJson('k', 'none')).toBe('none');
});

it('a name with a comma is not offered for a rule: the core would read the rest as the target', () => {
  const c = { device: '', metadata: { host: 'a,DIRECT,b.example.com', process: 'x,DIRECT', destinationIP: '' } } as unknown as Conn;
  expect([rulePayloadFor(c, 'DOMAIN'), rulePayloadFor(c, 'PROCESS-NAME')]).toEqual(['', '']);
});
