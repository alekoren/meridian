import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual';
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface Props<T> { items: readonly T[]; keyOf: (item: T, i: number) => string | number; estimate: number; render: (item: T, i: number) => ReactNode; overscan?: number; label?: string }
/** Virtualised list on the page scroll. Rows may have any height: they are measured. Rows get role=listitem. */
export function VirtualList<T>({ items, keyOf, estimate, render, overscan = 8, label }: Props<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => { const m = ref.current ? Math.round(ref.current.getBoundingClientRect().top + scrollY) : 0; if (m !== margin) setMargin(m); });
  const v = useWindowVirtualizer({ count: items.length, estimateSize: () => estimate, overscan, scrollMargin: margin, getItemKey: (i) => (items[i] === undefined ? i : keyOf(items[i]!, i)) });
  return (
    <div ref={ref} className="vlist" role="list" aria-label={label} style={{ height: v.getTotalSize() }}>
      {v.getVirtualItems().map((r) => items[r.index] !== undefined && <div key={r.key} role="listitem" data-index={r.index} ref={v.measureElement} style={{ transform: `translateY(${r.start - v.options.scrollMargin}px)` }}>{render(items[r.index]!, r.index)}</div>)}
    </div>
  );
}
/** Same, inside a scroll container you own (sheets, log console). */
export function VirtualListIn<T>({ items, keyOf, estimate, render, overscan = 8, label, scroller }: Props<T> & { scroller: RefObject<HTMLElement | null> }) {
  // The scroller may be a parent mounted in the same pass: its ref is set only after our first layout effect.
  const [, ready] = useState(false); useEffect(() => ready(true), []);
  const v = useVirtualizer({ count: items.length, estimateSize: () => estimate, overscan, getScrollElement: () => scroller.current, getItemKey: (i) => (items[i] === undefined ? i : keyOf(items[i]!, i)) });
  return (
    <div className="vlist" role="list" aria-label={label} style={{ height: v.getTotalSize() }}>
      {v.getVirtualItems().map((r) => items[r.index] !== undefined && <div key={r.key} role="listitem" data-index={r.index} ref={v.measureElement} style={{ transform: `translateY(${r.start}px)` }}>{render(items[r.index]!, r.index)}</div>)}
    </div>
  );
}
