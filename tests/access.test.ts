import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { glide, useDeviceName } from '@/app/hooks';
import { addressesOf } from '@/features/devices/model';

afterEach(() => { vi.unstubAllGlobals(); delete document.documentElement.dataset.motion; });
it('scripted scrolling is instant when motion is reduced in the system or in the panel', () => {
  const system = (reduce: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: reduce }));
  system(false); expect(glide()).toBe('smooth'); document.documentElement.dataset.motion = 'off'; expect(glide()).toBe('auto');
  document.documentElement.dataset.motion = 'on'; system(true); expect(glide()).toBe('auto');
});
it('a link with a name from Object.prototype finds no device and does not break the names', () => {
  for (const p of ['__proto__', 'constructor', 'toString']) expect([...addressesOf(p, { '10.0.0.2': 'TV' })]).toEqual([p]);
  expect([...addressesOf('10.0.0.2', { '10.0.0.2': 'TV', '10.0.0.3': 'TV' })].sort()).toEqual(['10.0.0.2', '10.0.0.3']);
  const Name = () => useDeviceName()('__proto__'); expect(renderToStaticMarkup(createElement(Name))).toBe('__proto__');
});
