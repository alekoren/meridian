import { RefreshCw, SearchX, SlidersHorizontal, Waypoints } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useCanWrite, useFilter, usePhone, usePolling } from '@/app/hooks';
import { navMsgs } from '@/app/nav';
import { navigate, useLocation } from '@/app/router';
import { common, useM } from '@/i18n';
import { BUILTIN, canUpdate, isGroup, loadProxies, memberKeys, refreshGroups, testAll, updateAllProviders, useProxies } from '@/stores/proxies';
import { useSession } from '@/stores/session';
import { useSettings, useUi } from '@/stores/settings';
import { Button, Empty, IconButton, PageHeader, SearchField, Segmented, SettingRow, Sheet, Skeleton, Switch } from '@/ui';
import { toast } from '@/ui/toast';
import { GroupDetail, TestButton } from './GroupDetail';
import { GroupList, type ListRow, useGroupItems } from './GroupList';
import { searchText } from './logic';
import { prx } from './messages';
import { NodeSheet, type NodeTarget } from './NodeSheet';
import { Providers } from './Providers';
import './proxies.css';

const NONE: string[] = [];
/** Scroll of the phone group list, restored when the user comes back from a group. */
let listScroll = 0; let cameFromList = false;

export default function Page() {
  const t = useM(prx); const n = useM(navMsgs); const c = useM(common); const phone = usePhone(); const write = useCanWrite(); const { params } = useLocation();
  const online = useSession((s) => s.status === 'online'); const loaded = useProxies((s) => s.loaded); const error = useProxies((s) => s.error); const groups = useProxies((s) => s.groups); const total = useProxies((s) => Object.keys(s.nodes).filter((k) => !BUILTIN.has(k)).length - s.groups.length);
  const [query, setQuery] = useState(''); const q = useDeferredValue(query.trim()); const filter = useFilter(q); const [options, setOptions] = useState(false); const [node, setNode] = useState<NodeTarget | null>(null);
  const tab = params.tab === 'providers' ? 'providers' : 'groups'; const inGroup = phone && tab === 'groups' && !!params.group;
  usePolling(() => { if (!useProxies.getState().progress) void loadProxies(); }, 60_000, online);
  usePolling(() => { if (useProxies.getState().loaded && !useProxies.getState().progress) void refreshGroups(); }, 5000, online);
  const openGroup = useCallback((g: string) => {
    setNode(null); const cur = document.querySelector('.prx-detail') ? 'group' : 'list';
    if (phone) { if (cur === 'list') { listScroll = scrollY; cameFromList = true; } navigate('proxies', { group: g }, cur === 'group'); scrollTo(0, 0); } else navigate('proxies', { group: g }, true);
  }, [phone]);
  const back = () => { if (cameFromList) { cameFromList = false; history.back(); } else navigate('proxies', {}, true); };

  const body = !loaded ? (error ? <Empty icon={Waypoints} title={t.loadError} action={<Button icon={RefreshCw} onClick={() => void loadProxies()}>{c.retry}</Button>}>{error}</Empty> : <Loading phone={phone} />)
    : tab === 'providers' ? <Providers query={q} test={filter.test} onInfo={setNode} /> : <Groups phone={phone} query={q} test={filter.test} param={params.group ?? ''} onOpen={openGroup} onBack={back} onInfo={setNode} onOptions={() => setOptions(true)} />;
  return (
    <div className="prx">
      {!inGroup && <PageHeader title={n.proxies} meta={loaded ? t.meta(groups.filter((g) => g !== 'GLOBAL').length, total) : undefined} actions={<>
        <Segmented label={t.tabs} value={tab} onChange={(v) => navigate('proxies', v === 'providers' ? { tab: v } : {}, true)} options={[{ value: 'groups', label: t.groups }, { value: 'providers', label: t.subs }]} />
        {write && loaded && (tab === 'providers' ? <UpdateAll /> : <TestButton label={t.testAll} onTest={() => void testAll()} />)}</>} />}
      {loaded && error && <div className="prx-notice"><span className="grow">{t.stale}: {error}</span><Button variant="ghost" onClick={() => void loadProxies()}>{c.retry}</Button></div>}
      {!inGroup && <ModeNotice onOpen={openGroup} />}
      <div className="prx-search"><SearchField value={query} onChange={setQuery} placeholder={tab === 'providers' ? t.searchSubs : t.search} aria-invalid={filter.invalid} />{phone && !inGroup && tab === 'groups' && <IconButton icon={SlidersHorizontal} label={t.view} onClick={() => setOptions(true)} />}{filter.invalid && <span className="prx-bad" role="alert">{t.badRegex}</span>}</div>
      {body}
      <Options open={options} onClose={() => setOptions(false)} />
      <NodeSheet target={node} onClose={() => setNode(null)} onOpenGroup={openGroup} />
    </div>
  );
}
function Loading({ phone }: { phone: boolean }) {
  const list = <div className="col">{Array.from({ length: 7 }, (_, i) => <Skeleton key={i} h={52} r={9} />)}</div>;
  return phone ? list : <div className="prx-md"><div>{list}</div><div className="col"><Skeleton h={34} w="50%" /><Skeleton h={90} r={9} /><Skeleton h={320} r={9} /></div></div>;
}
function UpdateAll() {
  const t = useM(prx); const p = useProxies((s) => s.updateProgress); const some = useProxies((s) => s.providers.some(canUpdate));
  if (!some) return null;
  return <Button icon={RefreshCw} busy={!!p} onClick={() => void updateAllProviders().then(({ ok, failed }) => { if (ok + failed) toast(failed ? t.someFailed(ok, failed) : t.allDone(ok), failed ? 'bad' : 'good'); })}>{p ? t.updating(p.done, p.total) : t.updateAll}</Button>;
}
function ModeNotice({ onOpen }: { onOpen: (g: string) => void }) {
  const t = useM(prx); const mode = useSession((s) => s.configs?.mode)?.toLowerCase();
  if (mode === 'direct') return <div className="prx-notice">{t.modeDirect}</div>;
  if (mode === 'global') return <div className="prx-notice"><span className="grow">{t.modeGlobal}</span><Button variant="ghost" onClick={() => onOpen('GLOBAL')}>{t.openGlobal}</Button></div>;
  return null;
}
function Options({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useM(prx); const s = useSettings(); const [split, setSplit] = useUi('proxies.split', false);
  return (
    <Sheet open={open} onClose={onClose} title={t.view} size="dialog">
      <SettingRow label={t.hideDead} hint={t.hideDeadHint}><Switch label={t.hideDead} checked={s.hideDead} onChange={(v) => s.set({ hideDead: v })} /></SettingRow>
      <SettingRow label={t.compact}><Switch label={t.compact} checked={s.proxyDensity === 'compact'} onChange={(v) => s.set({ proxyDensity: v ? 'compact' : 'comfortable' })} /></SettingRow>
      <SettingRow label={t.bySource}><Switch label={t.bySource} checked={split} onChange={setSplit} /></SettingRow>
      <SettingRow label={t.hidden} hint={t.hiddenHint}><Switch label={t.hidden} checked={s.showHiddenGroups} onChange={(v) => s.set({ showHiddenGroups: v })} /></SettingRow>
      {!s.viewOnly && <SettingRow label={t.closeOnSwitch} hint={t.closeOnSwitchHint}><Switch label={t.closeOnSwitch} checked={s.closeOnSwitch} onChange={(v) => s.set({ closeOnSwitch: v })} /></SettingRow>}
    </Sheet>
  );
}

function Groups({ phone, query, test, param, onOpen, onBack, onInfo, onOptions }: { phone: boolean; query: string; test: (s: string) => boolean; param: string; onOpen: (g: string) => void; onBack: () => void; onInfo: (x: NodeTarget) => void; onOptions: () => void }) {
  const t = useM(prx); const groups = useProxies((s) => s.groups); const nodes = useProxies((s) => s.nodes); const index = useProxies((s) => s.index); const mode = useSession((s) => s.configs?.mode)?.toLowerCase();
  const showHidden = useSettings((s) => s.showHiddenGroups); const favorites = useSettings((s) => s.favorites); const setSetting = useSettings((s) => s.set); const [shut, setShut] = useUi<string[]>('proxies.shutGroups', NONE); const [last, setLast] = useUi('proxies.group', '');
  const aside = useRef<HTMLElement>(null); const jumpBox = useRef<HTMLDivElement>(null); const [jump, setJump] = useState(false);

  const isHidden = useCallback((g: string) => { const p = nodes[g]; return (isGroup(p) && p.hidden) || (g === 'GLOBAL' && mode !== 'global'); }, [nodes, mode]);
  const visible = useMemo(() => groups.filter((g) => showHidden || !isHidden(g)), [groups, showHidden, isHidden]);
  // Text of a node does not depend on latency: match by identity of the name list, not on every test result.
  const matched = useMemo(() => { if (!query) return null; const all = useProxies.getState().nodes; return new Set(Object.keys(index).flatMap((x) => index[x]!).filter((k) => test(searchText(k, all[k])))); }, [query, test, index]);
  const hits = useMemo(() => { if (!matched) return undefined; const m = new Map<string, number>(); for (const g of visible) { const p = nodes[g]; if (isGroup(p)) m.set(g, memberKeys(p, index).reduce((a, k) => a + (matched.has(k) ? 1 : 0), 0)); } return m; }, [matched, visible, nodes, index]);
  const names = useMemo(() => (hits ? visible.filter((g) => test(g) || hits.get(g)! > 0) : visible), [visible, hits, test]);
  const phoneDetail = phone && !!param; const needList = !phoneDetail || jump; const items = useGroupItems(needList ? names : NONE, hits);
  const rows = useMemo(() => {
    const favs = items.filter((x) => favorites.includes(x.name)); const rest = items.filter((x) => !favorites.includes(x.name)); const hid = rest.filter((x) => isHidden(x.name)); const main = rest.filter((x) => !isHidden(x.name));
    const parts = ([['favs', favs], ['allGroups', main], ['hiddenSec', hid]] as const).filter(([, l]) => l.length);
    return parts.flatMap(([id, l]): ListRow[] => { const open = !!query || !shut.includes(id); return [...(parts.length > 1 ? [{ kind: 'head' as const, id, count: l.length, open }] : []), ...(open || parts.length === 1 ? l.map((item) => ({ kind: 'group' as const, item })) : [])]; });
  }, [items, favorites, isHidden, shut, query]);
  const toggle = (id: string) => setShut(shut.includes(id) ? shut.filter((x) => x !== id) : [...shut, id]);

  const first = rows.find((r) => r.kind === 'group'); const wanted = param || (phone ? '' : isGroup(nodes[last]) && visible.includes(last) ? last : first?.kind === 'group' ? first.item.name : visible[0] ?? '');
  const g = wanted ? nodes[wanted] : undefined;
  useEffect(() => { if (param && param !== last && isGroup(nodes[param])) setLast(param); }, [param]); // eslint-disable-line
  useLayoutEffect(() => { if (phone && !param && listScroll) { const y = listScroll; listScroll = 0; requestAnimationFrame(() => scrollTo(0, y)); } }, [phone, param]);
  const elsewhere = useMemo(() => (hits ? names.filter((x) => x !== wanted) : NONE), [hits, names, wanted]);

  if (!visible.length && !param) return <Empty icon={Waypoints} title={groups.some((x) => x !== 'GLOBAL') ? t.allHidden : t.noGroups} action={groups.some((x) => x !== 'GLOBAL') ? <Button onClick={() => setSetting({ showHiddenGroups: true })}>{t.hidden}</Button> : undefined}>{groups.some((x) => x !== 'GLOBAL') ? undefined : t.noGroupsHint}</Empty>;
  const none = <Empty icon={SearchX} title={t.noMatch0} />;
  const detail = isGroup(g) ? <GroupDetail g={g} query={query} test={test} phone={phone} elsewhere={elsewhere} onBack={onBack} onJump={() => setJump(true)} onOpen={onOpen} onInfo={onInfo} onOptions={onOptions} /> : <Empty icon={SearchX} title={t.groupGone(wanted)} action={<Button onClick={onBack}>{t.back}</Button>} />;
  if (phone) return param ? <>{detail}<Sheet open={jump} onClose={() => setJump(false)} title={t.jump}><div ref={jumpBox} className="prx-jump"><GroupList rows={rows} selected={wanted} scroller={jumpBox} onToggle={toggle} onOpen={(x) => { setJump(false); onOpen(x); }} /></div></Sheet></> : rows.length ? <div className="prx-list"><GroupList rows={rows} onToggle={toggle} onOpen={onOpen} /></div> : none;
  return <div className="prx-md"><aside ref={aside} className="prx-aside" aria-label={t.groups}>{rows.length ? <GroupList rows={rows} selected={wanted} scroller={aside} onToggle={toggle} onOpen={onOpen} /> : none}</aside>{detail}</div>;
}
