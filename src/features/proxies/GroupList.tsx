import { ChevronDown, ChevronRight, Pin, Star } from 'lucide-react';
import { memo, type RefObject, useMemo, useEffect, useState } from 'react';
import type { ProxyGroup } from '@/api/types';
import { useM } from '@/i18n';
import { chainKeys, fixedOf, isGroup, memberKeys, memberReading, splitKey, testUrlOf, useProxies } from '@/stores/proxies';
import { useSettings } from '@/stores/settings';
import { cx } from '@/ui';
import { VirtualList, VirtualListIn } from '@/ui/VirtualList';
import { groupKind, isEmptyGroup, type Stats, statsOf } from './logic';
import { prx, useNodeName } from './messages';
import { Lat } from './NodeGrid';

export interface GroupItem { name: string; g: ProxyGroup; current: string; ms: number | undefined; other?: boolean; stats: Stats; testing: boolean; fav: boolean; hits?: number }
export type ListRow = { kind: 'head'; id: 'favs' | 'allGroups' | 'hiddenSec'; count: number; open: boolean } | { kind: 'group'; item: GroupItem };

/** Everything a group row shows, derived once per data change. */
export function useGroupItems(names: string[], hits?: ReadonlyMap<string, number>): GroupItem[] {
  const nodes = useProxies((s) => s.nodes); const index = useProxies((s) => s.index); const testing = useProxies((s) => s.testing); const favorites = useSettings((s) => s.favorites); const testUrl = useSettings((s) => s.testUrl);
  const base = useMemo(() => names.flatMap((name) => {
    const g = nodes[name]; if (!isGroup(g)) return [];
    const v = { nodes, index }; const url = testUrlOf(g); const leaf = chainKeys(v, name).at(-1)!; const r = leaf === name ? { ms: undefined } : memberReading(v, chainKeys(v, name)[1]!, url);
    return [{ name, g, leaf, current: leaf === name ? '' : splitKey(leaf).name, ms: r.ms, other: 'other' in r ? r.other : undefined, stats: statsOf(v, memberKeys(g, index), url) }];
  }), [names, nodes, index, testUrl]);
  return useMemo(() => base.map(({ leaf, ...x }) => ({ ...x, testing: testing.has(leaf), fav: favorites.includes(x.name), hits: hits?.get(x.name) })), [base, testing, favorites, hits]);
}

const same = (a: { item: GroupItem; selected: boolean }, b: { item: GroupItem; selected: boolean }) => a.selected === b.selected && (Object.keys(b.item) as (keyof GroupItem)[]).every((k) => (k === 'stats' ? a.item.stats.ok === b.item.stats.ok && a.item.stats.total === b.item.stats.total && a.item.stats.dead === b.item.stats.dead : a.item[k] === b.item[k]));
const GroupRow = memo(function GroupRow({ item: x, selected, onOpen }: { item: GroupItem; selected: boolean; onOpen: (g: string) => void }) {
  const t = useM(prx); const show = useNodeName(); const pinned = !!fixedOf(x.g); const kind = groupKind(x.g.type); const tested = x.stats.ok + x.stats.dead > 0;
  return (
    <button type="button" className={cx('prx-group', selected && 'is-on')} aria-current={selected || undefined} onClick={() => onOpen(x.name)} title={x.name}>
      <span className="prx-g-name">{x.fav && <Star size={12} className="prx-star" />}<b className="truncate">{x.name}</b></span>
      <span className="prx-g-count num" title={tested ? t.alive(x.stats.ok, x.stats.total) : t.nodes(x.stats.total)}>{tested ? `${x.stats.ok}/${x.stats.total}` : x.stats.total}</span>
      <span className="prx-g-now">{pinned && <Pin size={12} aria-label={t.pinned} />}<span className="truncate">{x.hits != null && x.hits > 0 ? t.hits(x.hits) : isEmptyGroup(x.g) ? t.emptyGroup : show(x.current) || (kind === 'balance' ? t.spread : '–')}</span></span>
      <span className="prx-g-lat">{kind === 'balance' ? <span className="faint prx-g-kind">{t[kind]}</span> : <Lat ms={x.ms} other={x.other} testing={x.testing} />}</span>
      <ChevronRight size={17} className="prx-g-go" />
    </button>
  );
}, (a, b) => a.onOpen === b.onOpen && same(a, b));

export function GroupList({ rows, selected, onOpen, onToggle, scroller }: { rows: ListRow[]; selected?: string; onOpen: (g: string) => void; onToggle: (id: string) => void; scroller?: RefObject<HTMLElement | null> }) {
  const t = useM(prx);
  // The scroll container is our parent, so its ref is still empty on the first layout pass: render once more when it is there.
  const [, ready] = useState(false); useEffect(() => ready(true), []);
  const props = {
    items: rows, keyOf: (r: ListRow) => (r.kind === 'head' ? `h:${r.id}` : `g:${r.item.name}`), estimate: 61, label: t.groups,
    render: (r: ListRow) => r.kind === 'head' ? <button type="button" className="prx-sec" aria-expanded={r.open} onClick={() => onToggle(r.id)}><ChevronDown size={16} className={cx('prx-chev', !r.open && 'is-shut')} />{t[r.id]}<span className="faint num">{r.count}</span></button> : <GroupRow item={r.item} selected={r.item.name === selected} onOpen={onOpen} />,
  };
  return scroller ? <VirtualListIn {...props} scroller={scroller} /> : <VirtualList {...props} />;
}
