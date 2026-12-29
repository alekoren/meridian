import { ChevronDown, Info, Pin, Star } from 'lucide-react';
import { memo, type ReactNode, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Proxy } from '@/api/types';
import { useM } from '@/i18n';
import { canTest, isGroup, leafKey, memberReading, splitKey, useProxies } from '@/stores/proxies';
import { useSettings } from '@/stores/settings';
import { cx, IconButton, Latency, Spinner } from '@/ui';
import { VirtualList } from '@/ui/VirtualList';
import { type Section, toRows, type Row } from './logic';
import { prx, useNodeName } from './messages';

/** Keeps the previous value while `frozen()` so rows never move under the finger or during a test. A new `reset` key always refreshes. */
export function useSettled<T>(value: T, frozen: () => boolean, reset: string): T {
  const ref = useRef({ value, reset });
  if (ref.current.reset !== reset || !frozen()) ref.current = { value, reset };
  return ref.current.value;
}
/** True between pointer down and up anywhere inside the element that gets the props. */
export function usePressed() {
  const down = useRef(false);
  const onPointerDown = useCallback(() => {
    down.current = true;
    const off = () => { down.current = false; removeEventListener('pointerup', off, true); removeEventListener('pointercancel', off, true); };
    addEventListener('pointerup', off, true); addEventListener('pointercancel', off, true);
  }, []);
  return { down, onPointerDown };
}
/** Latency with a mark when the number comes from another test URL. */
export function Lat({ ms, other, testing, onTest }: { ms: number | undefined; other?: boolean; testing?: boolean; onTest?: () => void }) {
  const t = useM(prx);
  return <span className={cx('prx-lat', other && 'is-other')}>{other && !testing && <i aria-hidden>≈</i>}<Latency ms={ms} testing={testing} onTest={onTest} label={other && ms ? `${t.ms(ms)}. ${t.otherUrl}` : undefined} /></span>;
}

interface CellProps { k: string; node: Proxy | undefined; leaf: string; ms: number | undefined; other?: boolean; testing: boolean; selected: boolean; pinned: boolean; pending: boolean; fav: boolean; compact: boolean; action: 'select' | 'pin' | null; write: boolean; onPick: (k: string) => void; onTest: (k: string) => void; onInfo: (k: string) => void }
const Cell = memo(function Cell({ k, node, leaf, ms, other, testing, selected, pinned, pending, fav, compact, action, write, onPick, onTest, onInfo }: CellProps) {
  const t = useM(prx); const show = useNodeName(); const { provider, name: raw } = splitKey(k); const name = show(raw); const group = isGroup(node);
  const sub = group ? (leaf && leaf !== k ? `→ ${show(splitKey(leaf).name)}` : t.spread) : [node?.type, provider, node?.xudp ? 'XUDP' : node?.udp && 'UDP', node?.tfo && 'TFO', node?.['dialer-proxy'] && `↗ ${node['dialer-proxy']}`].filter(Boolean).join(' · ');
  return (
    <div className={cx('prx-cell', selected && 'is-on', ms === 0 && 'is-dead')}>
      <button type="button" className="prx-main" aria-pressed={action ? selected : undefined} title={name} onClick={() => (action ? onPick(k) : onInfo(k))}>
        <span className="sr-only">{action === 'pin' ? t.pin : action ? t.choose : t.details}: </span>
        {action && <span className="prx-mark" aria-hidden>{pending ? <Spinner size={14} /> : pinned ? <Pin size={14} /> : <i />}</span>}
        <span className="grow"><span className="prx-name">{fav && <Star size={12} className="prx-star" />}<span>{name}</span></span>{!compact && <span className="prx-sub truncate">{sub}</span>}</span>
      </button>
      <Lat ms={ms} other={other} testing={testing} onTest={write && canTest(k) ? () => onTest(k) : undefined} />
      <IconButton icon={Info} label={`${t.details}: ${name}`} className="prx-info" onClick={() => onInfo(k)} />
    </div>
  );
});

interface GridProps {
  sections: Section[]; url: string; label: string;
  selected?: string; pinned?: string; pendingName?: string;
  action: 'select' | 'pin' | null; write: boolean;
  collapsed: ReadonlySet<string>; onToggle?: (id: string) => void; sectionTitle?: (id: string) => string;
  onPick: (k: string) => void; onTest: (k: string) => void; onInfo: (k: string) => void;
  footer?: ReactNode;
}
export function NodeGrid({ sections, url, label, selected, pinned, pendingName, action, write, collapsed, onToggle, sectionTitle, onPick, onTest, onInfo, footer }: GridProps) {
  const t = useM(prx); const box = useRef<HTMLDivElement>(null); const [width, setWidth] = useState(0);
  const nodes = useProxies((s) => s.nodes); const index = useProxies((s) => s.index); const testing = useProxies((s) => s.testing);
  const compact = useSettings((s) => s.proxyDensity) === 'compact'; const favorites = useSettings((s) => s.favorites);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return; setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth)); ro.observe(el); return () => ro.disconnect();
  }, []);
  // stable handlers keep memoised cells from re-rendering
  const cb = useRef({ onPick, onTest, onInfo }); cb.current = { onPick, onTest, onInfo };
  const pick = useCallback((k: string) => cb.current.onPick(k), []); const test = useCallback((k: string) => cb.current.onTest(k), []); const info = useCallback((k: string) => cb.current.onInfo(k), []);
  const cols = Math.max(1, Math.floor(width / (compact ? 265 : 290))); const favs = useMemo(() => new Set(favorites), [favorites]); const view = { nodes, index };
  const rows = useMemo(() => toRows(sections, cols, collapsed), [sections, cols, collapsed]);
  const render = (r: Row) => r.kind === 'head'
    ? <button type="button" className="prx-sec" aria-expanded={r.open} onClick={() => onToggle?.(r.id)}><ChevronDown size={16} className={cx('prx-chev', !r.open && 'is-shut')} /><span className="truncate">{sectionTitle?.(r.id) ?? r.id}</span><span className="faint num">{r.count}</span></button>
    : <div className="prx-row" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>{r.keys.map((k) => { const x = memberReading(view, k, url); const p = nodes[k]; return <Cell key={k} k={k} node={p} leaf={isGroup(p) ? leafKey(view, k) : k} ms={x.ms} other={x.other} testing={testing.has(k)} selected={k === selected} pinned={k === pinned} pending={k === selected && !!pendingName} fav={favs.has(splitKey(k).name)} compact={compact} action={action} write={write} onPick={pick} onTest={test} onInfo={info} />; })}</div>;
  return <div ref={box} className={cx('prx-grid', compact && 'is-compact')}>{width > 0 && <VirtualList items={rows} keyOf={(r) => `${r.kind}${r.id}:${cols}`} estimate={compact ? 45 : 59} render={render} label={label} />}{footer ?? null}<span className="sr-only" aria-live="polite">{pendingName ? t.chosen : ''}</span></div>;
}
