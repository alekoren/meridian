import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
/**
 * Virtual list on the page scroll with row heights known in advance (no measuring) and, for tables, keyboard selection.
 * `size` is in rem. `head` is the sticky header row of a table.
 */
export function List<T>({ items, keyOf, size, render, label, table, head, columns, boxRef, onOpen, onDelete, onTouch, hint }: {
  items: readonly T[]; keyOf: (x: T) => string; size: (x: T) => number; render: (x: T, active: boolean) => ReactNode; label: string; table?: boolean; head?: ReactNode; columns?: number;
  boxRef: RefObject<HTMLDivElement | null>; onOpen: (x: T) => void; onDelete: (x: T) => void; onTouch: () => void; hint?: string;
}) {
  const id = useId(); const [margin, setMargin] = useState(0); const [active, setActive] = useState<string | null>(null); const [focus, setFocus] = useState(false);
  const px = useRef(rem());
  useLayoutEffect(() => { const t = boxRef.current ? Math.round(boxRef.current.getBoundingClientRect().top + scrollY) : 0; if (t !== margin) setMargin(t); });
  useEffect(() => { const f = () => { px.current = rem(); }; addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  const cover = () => { const g = boxRef.current?.parentElement?.querySelector('.con-head'); return g ? g.getBoundingClientRect().height + parseFloat(getComputedStyle(g).top || '0') : 60; };
  const v = useWindowVirtualizer({ count: items.length, estimateSize: (i) => (items[i] === undefined ? 40 : size(items[i]!) * px.current), overscan: 6, scrollMargin: margin, getItemKey: (i) => (items[i] === undefined ? i : keyOf(items[i]!)) });
  const index = active === null ? -1 : items.findIndex((x) => keyOf(x) === active);
  const move = (i: number) => {
    const n = Math.max(0, Math.min(items.length - 1, i)); const x = items[n]; if (!x) return;
    setActive(keyOf(x)); setFocus(true); onTouch();
    const top = items.slice(0, n).reduce((a, y) => a + size(y) * px.current, 0) + margin; const h = size(x) * px.current; const c = cover();
    if (top - scrollY < c) scrollTo(0, top - c); else if (top + h - scrollY > innerHeight - 8) scrollTo(0, top + h - innerHeight + 8);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const page = Math.max(1, Math.floor((innerHeight - 160) / (2.5 * px.current)));
    const to = { ArrowDown: index + 1, ArrowUp: Math.max(0, index - 1), Home: 0, End: items.length - 1, PageDown: index + page, PageUp: index - page }[e.key];
    if (to !== undefined) { e.preventDefault(); move(to); return; }
    const x = items[index]; if (!x) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(x); } else if (e.key === 'Delete') { e.preventDefault(); onDelete(x); }
  };
  const rows = v.getVirtualItems();
  const body = (
    <div ref={boxRef} className="con-body" role={table ? 'rowgroup' : 'list'} aria-label={table ? undefined : label} style={{ height: v.getTotalSize() }}>
      {rows.map((r) => { const x = items[r.index]; if (x === undefined) return null; const k = keyOf(x); const on = table && focus && k === active;
        return <div key={r.key} id={table ? `${id}${k}` : undefined} role={table ? 'row' : 'listitem'} aria-rowindex={table ? r.index + 2 : undefined} aria-selected={table ? !!on : undefined} className={on ? 'con-item is-cursor' : 'con-item'} style={{ height: r.size, transform: `translateY(${r.start - margin}px)` }}>{render(x, !!on)}</div>; })}
    </div>
  );
  if (!table) return body;
  return (
    <div className="con-table" role="grid" tabIndex={0} aria-label={label} title={undefined} aria-description={hint} aria-rowcount={items.length + 1} aria-colcount={columns} aria-activedescendant={index >= 0 && rows.some((r) => r.index === index) ? `${id}${active}` : undefined}
      onKeyDown={onKey} onFocus={(e) => { if (e.target === e.currentTarget) { setFocus(e.currentTarget.matches(':focus-visible')); if (index < 0 && items[0]) setActive(keyOf(items[0])); } }} onBlur={() => setFocus(false)}>
      {head}{body}
    </div>
  );
}
