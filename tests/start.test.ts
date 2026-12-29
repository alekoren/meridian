import { readFileSync } from 'node:fs';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import { useSession } from '@/stores/session';
import { useToasts } from '@/ui/toast';

vi.mock('@/features/setup', () => { throw new Error('file is gone'); });
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe('theme before the first paint', () => {
  const page = readFileSync('index.html', 'utf8'); const el = document.documentElement;
  const start = (stored?: string) => {
    localStorage.clear(); delete el.dataset.theme; delete el.dataset.oled; if (stored != null) localStorage.setItem('meridian:settings', stored);
    const src = /<script src="\.\/([^"]+)"><\/script>/.exec(page.slice(0, page.indexOf('</head>')))?.[1]; expect(src).toBeTruthy();
    new Function(readFileSync(`public/${src}`, 'utf8'))(); return [el.dataset.theme, el.dataset.oled];
  };
  it('takes the saved theme', () => {
    expect(start('{"theme":"dark","oled":true}')).toEqual(['dark', 'true']); expect(start('{"theme":"light","oled":false}')).toEqual(['light', undefined]);
  });
  it('leaves everything else to the panel', () => {
    for (const s of [undefined, '{"theme":"system"}', '{"theme":"<b>","oled":"yes"}', 'null', '[]', '{broken']) expect(start(s)).toEqual([undefined, undefined]);
  });
});

describe('Retry after the code of a screen did not load', () => {
  let root: Root; let box: HTMLElement; const reload = vi.fn();
  const button = () => box.querySelector<HTMLButtonElement>('.empty button')!;
  const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r)); });
  beforeEach(async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.stubGlobal('location', { href: 'http://core.test/ui/#/', pathname: '/ui/', search: '', hash: '', origin: 'http://core.test', reload });
    vi.spyOn(console, 'error').mockImplementation(() => {}); reload.mockClear(); useToasts.setState({ items: [] }); useSession.setState({ status: 'idle', activeId: null, backends: [] });
    box = document.createElement('div'); document.body.append(box); root = createRoot(box);
    act(() => root.render(h(App))); await vi.waitFor(async () => { await settle(); expect(button()).toBeTruthy(); });
  });
  afterEach(() => { act(() => root.unmount()); box.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('stays in the panel and says so while the panel cannot be loaded', async () => {
    for (const answer of [() => Promise.reject(new TypeError('refused')), () => Promise.resolve({ ok: false } as Response)]) {
      useToasts.setState({ items: [] }); vi.stubGlobal('fetch', vi.fn(answer)); act(() => button().click()); await settle();
      expect(reload).not.toHaveBeenCalled(); expect(useToasts.getState().items).toHaveLength(1); expect(button().disabled).toBe(false);
    }
  });
  it('reloads when the panel answers', async () => {
    const f = vi.fn(() => Promise.resolve({ ok: true } as Response)); vi.stubGlobal('fetch', f); act(() => button().click()); await settle();
    expect(f).toHaveBeenCalledWith('http://core.test/ui/#/', expect.objectContaining({ cache: 'no-store' })); expect(reload).toHaveBeenCalledOnce(); expect(useToasts.getState().items).toHaveLength(0);
  });
  it('gives up on a silent server after five seconds', async () => {
    vi.useFakeTimers(); vi.stubGlobal('fetch', (_: string, o: RequestInit) => new Promise((_ok, no) => o.signal!.addEventListener('abort', () => no(new Error('aborted')))));
    act(() => button().click()); expect(button().disabled).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(5000)); expect(reload).not.toHaveBeenCalled(); expect(useToasts.getState().items).toHaveLength(1); expect(button().disabled).toBe(false);
  });
  it('does not reload another section when the answer comes late', async () => {
    let ok = (_: Response) => {}; vi.stubGlobal('fetch', () => new Promise<Response>((r) => { ok = r; })); act(() => button().click());
    act(() => root.render(null)); ok({ ok: true } as Response); await settle(); expect(reload).not.toHaveBeenCalled();
  });
});
