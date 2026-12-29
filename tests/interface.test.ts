import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigate, useLocation } from '@/app/router';
import { IconButton, Menu, SearchField, Sheet } from '@/ui';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root; let box: HTMLElement;
const show = (node: ReactNode) => act(() => root.render(node));
const press = (el: Element, key: string) => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }); act(() => { el.dispatchEvent(e); }); return e; };
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  history.replaceState(null, '', location.pathname);
  box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.restoreAllMocks(); });

describe('address', () => {
  const Where = () => h('b', null, useLocation().route);
  it('returns to the overview when Back leads to an address without a hash', async () => {
    show(h(Where)); act(() => navigate('proxies')); expect(box.textContent).toBe('proxies');
    await act(async () => { const done = new Promise((r) => addEventListener('hashchange', r, { once: true })); history.back(); await done; });
    expect(location.hash).toBe(''); expect(box.textContent).toBe('overview');
  });
  it('still switches sections where history refuses changes', () => {
    show(h(Where)); vi.spyOn(history, 'pushState').mockImplementation(() => { throw new DOMException('no', 'SecurityError'); });
    act(() => navigate('logs')); expect(box.textContent).toBe('logs');
    vi.restoreAllMocks(); act(() => navigate('rules')); expect(box.textContent).toBe('rules'); expect(location.hash).toBe('#/rules');
  });
});

describe('sheet', () => {
  const pointer = (el: Element, type: string) => act(() => { el.dispatchEvent(new MouseEvent(type, { bubbles: true })); });
  it('closes by a click outside, but not when text selection ends outside', () => {
    const close = vi.fn(); show(h(Sheet, { open: true, onClose: close, title: 'T', children: h('input') }));
    const d = document.querySelector('dialog')!;
    pointer(d.querySelector('input')!, 'pointerdown'); pointer(d, 'click'); expect(close).not.toHaveBeenCalled();
    pointer(d, 'pointerdown'); pointer(d, 'click'); expect(close).toHaveBeenCalledOnce();
  });
  it('Escape in a filled search field only clears it', () => {
    const change = vi.fn(); show(h(SearchField, { value: 'abc', onChange: change }));
    expect(press(box.querySelector('input')!, 'Escape').defaultPrevented).toBe(true); expect(change).toHaveBeenCalledWith('');
    show(h(SearchField, { value: '', onChange: change })); expect(press(box.querySelector('input')!, 'Escape').defaultPrevented).toBe(false);
  });
});

it('Tab in a menu continues from its button', () => {
  show(h(Menu, { label: 'M', items: [{ label: 'One', onSelect: () => {} }], trigger: (p) => h(IconButton, { icon: () => null, label: 'Open', ...p }) }));
  const btn = box.querySelector('button')!; act(() => btn.click());
  const item = document.querySelector('[role=menuitem]')!; expect(document.activeElement).toBe(item);
  expect(press(item, 'Tab').defaultPrevented).toBe(false); expect(document.querySelector('[role=menu]')).toBeNull(); expect(document.activeElement).toBe(btn);
});
