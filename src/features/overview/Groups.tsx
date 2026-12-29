import { Check, ChevronRight, Gauge, Layers, ListChecks } from 'lucide-react';
import { memo, useMemo, useRef, useState } from 'react';
import { useCanWrite, useFilter, usePolling } from '@/app/hooks';
import { navigate } from '@/app/router';
import { useM } from '@/i18n';
import { speed } from '@/lib/format';
import { chainOf, fixedOf, isGroup, loadProxies, memberKeys, memberReading, nowOf, refreshGroups, selectNode, splitKey, testGroup, testUrlOf, unfixGroup, useProxies } from '@/stores/proxies';
import { useSettings } from '@/stores/settings';
import { Badge, Button, Card, Empty, IconButton, Latency, SearchField, Sheet, Skeleton } from '@/ui';
import { VirtualListIn } from '@/ui/VirtualList';
import type { GroupLoad } from './live';
import { ovw } from './messages';

interface RowProps { name: string; chain: string; ms: number | undefined; load: number; pin: string; pinned: boolean; onOpen: (g: string) => void }
const GroupRow = memo(function GroupRow({ name, chain, ms, load, pin, pinned, onOpen }: RowProps) {
  const t = useM(ovw);
  return <button type="button" className="ovw-group" onClick={() => onOpen(name)}><span className="ovw-gname"><b className="truncate">{name}</b><span className="truncate muted">{chain || '–'}{pin && `, ${pinned ? t.pinned : t.pinnedTo(pin)}`}</span></span><span className="num muted ovw-rate">{load >= 1 ? speed(load) : ''}</span><Latency ms={ms} /><ChevronRight size={16} className="faint" /></button>;
});
export function Groups({ shown, chosen, setChosen, loads, mode }: { shown: string[]; chosen: string[] | null; setChosen: (v: string[] | null) => void; loads: Map<string, GroupLoad>; mode: string }) {
  const t = useM(ovw); const map = useProxies((s) => s.map); const nodes = useProxies((s) => s.nodes); const index = useProxies((s) => s.index); const loaded = useProxies((s) => s.loaded); const error = useProxies((s) => s.error); const [open, setOpen] = useState<string | null>(null); const [edit, setEdit] = useState(false);
  usePolling(() => void refreshGroups(), 15_000, loaded);
  return (
    <Card title={t.groups} actions={<IconButton icon={ListChecks} label={t.choose} onClick={() => setEdit(true)} />} flush>
      {mode === 'direct' && <p className="ovw-inline muted">{t.directNote}</p>}
      {!loaded ? (error ? <Empty icon={Layers} title={t.loadFail} action={<Button onClick={() => void loadProxies()}>{t.retry}</Button>}>{error}</Empty> : <div className="ovw-skel">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={36} />)}</div>)
        : !shown.length ? <Empty icon={Layers} title={t.noGroups} action={<Button onClick={() => setEdit(true)}>{t.choose}</Button>}>{t.noGroupsText}</Empty>
          : shown.map((g) => <GroupRow key={g} name={g} chain={map[g]?.type === 'LoadBalance' ? t.spreads : chainOf(map, g).slice(1).map((n) => (n === 'DIRECT' ? t.directly : n.startsWith('REJECT') ? t.blocked : n)).join(' → ')} ms={memberReading({ nodes, index }, g, testUrlOf(map[g])).ms} load={loads.get(g)?.rate ?? 0} pin={fixedOf(map[g])} pinned={fixedOf(map[g]) === nowOf(map[g])} onOpen={setOpen} />)}
      <GroupSheet name={open} onClose={() => setOpen(null)} />
      <Chooser open={edit} onClose={() => setEdit(false)} shown={shown} chosen={chosen} setChosen={setChosen} />
    </Card>
  );
}
function GroupSheet({ name, onClose }: { name: string | null; onClose: () => void }) {
  const t = useM(ovw); const [q, setQ] = useState(''); const nodes = useProxies((s) => s.nodes); const index = useProxies((s) => s.index); const testing = useProxies((s) => s.testing); const pending = useProxies((s) => (name ? s.pending[name] : undefined)); const write = useCanWrite(); const f = useFilter(q);
  const scroller = useRef<HTMLElement | null>(null); const [ready, setReady] = useState(false); const g = name ? nodes[name] : undefined; const group = isGroup(g) ? g : undefined; const keys = useMemo(() => (group ? memberKeys(group, index) : []), [group, index]);
  const list = useMemo(() => keys.filter((k) => f.test(splitKey(k).name + ' ' + splitKey(k).provider)), [keys, f]); const now = pending ?? nowOf(g); const nowKey = group && now ? keys[group.all.indexOf(now)] : undefined; const can = write && group?.type !== 'LoadBalance'; const fixed = group?.type !== 'Selector' && !!fixedOf(g); const pinKey = group && fixed ? keys[group.all.indexOf(fixedOf(g))] : undefined; const url = testUrlOf(g); const busy = keys.some((k) => testing.has(k));
  const close = () => { onClose(); setQ(''); setReady(false); };
  return (
    <Sheet open={!!group} onClose={close} title={name ?? ''} subtitle={now ? `${t.now}: ${now === 'DIRECT' ? t.directly : now}` : undefined} footer={group && <>{write && <Button icon={Gauge} busy={busy} onClick={() => void testGroup(group.name)}>{t.test}</Button>}{fixed && write && <Button onClick={() => void unfixGroup(group.name)}>{t.unpin}</Button>}<Button variant="ghost" onClick={() => navigate('proxies', { group: group.name })}>{t.openGroup}</Button></>}>
      {group && <div ref={(el) => { const s = el?.closest<HTMLElement>('.sheet-body') ?? null; if (s && s !== scroller.current) { scroller.current = s; setReady(true); } else if (s && !ready) setReady(true); }}>
        {group.type === 'LoadBalance' ? <p className="muted ovw-note">{t.balance}</p> : !write && <p className="muted ovw-note">{t.viewOnly}</p>}
        {keys.length > 8 && <SearchField value={q} onChange={setQ} placeholder={t.find} />}
        {!list.length && <Empty icon={Layers} title={t.nothing} action={<Button onClick={() => setQ('')}>{t.clear}</Button>} />}
        {ready && <VirtualListIn items={list} keyOf={(k) => k} estimate={48} scroller={scroller} label={name ?? ''} render={(k) => {
          const { name: n, provider } = splitKey(k); const on = k === nowKey; const inner = <><span className="ovw-check">{on && <Check size={16} />}</span><span className="ovw-gname"><span className="truncate">{n === 'DIRECT' ? t.directly : n.startsWith('REJECT') ? t.blocked : n}</span>{(isGroup(nodes[k]) || provider) && <small className="truncate muted">{isGroup(nodes[k]) ? nodes[k].type === 'LoadBalance' ? t.spreads : `${t.nested}: ${(nowOf(nodes[k]) === 'DIRECT' ? t.directly : nowOf(nodes[k])) || '–'}` : provider}</small>}</span>{(on || k === pinKey) && <Badge tone="accent">{k === pinKey ? t.pinned : t.chosen}</Badge>}<Latency ms={memberReading({ nodes, index }, k, url).ms} testing={testing.has(k)} /></>;
          return can ? <button type="button" className={`ovw-node${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => void selectNode(group.name, n)}>{inner}</button> : <div className={`ovw-node${on ? ' is-on' : ''}`}>{inner}</div>;
        }} />}
      </div>}
    </Sheet>
  );
}
function Chooser({ open, onClose, shown, chosen, setChosen }: { open: boolean; onClose: () => void; shown: string[]; chosen: string[] | null; setChosen: (v: string[] | null) => void }) {
  const t = useM(ovw); const all = useProxies((s) => s.groups); const favorites = useSettings((s) => s.favorites); const set = new Set(chosen ?? shown); const groups = all.filter((g) => g !== 'GLOBAL');
  return (
    <Sheet open={open} onClose={onClose} title={t.choose} subtitle={t.chooseHint} footer={<><Button disabled={!chosen} onClick={() => setChosen(null)}>{t.auto}</Button><Button variant="primary" onClick={onClose}>{t.doneBtn}</Button></>}>
      <div>{groups.map((g) => <label key={g} className="ovw-choose"><input type="checkbox" checked={set.has(g)} onChange={() => { const n = new Set(set); if (n.has(g)) n.delete(g); else n.add(g); setChosen(groups.filter((x) => n.has(x))); }} /><span className="truncate grow">{g}</span>{favorites.includes(g) && <span aria-hidden className="muted">★</span>}</label>)}</div>
    </Sheet>
  );
}
