import { ArrowLeft, ArrowLeftRight, ChevronRight, ChevronsUpDown, Gauge, PinOff, SearchX, SlidersHorizontal, Square, Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useCanWrite } from '@/app/hooks';
import { href } from '@/app/router';
import type { ProxyGroup } from '@/api/types';
import { useM } from '@/i18n';
import { int } from '@/lib/format';
import { useConnections } from '@/stores/connections';
import { cancelTests, chainKeys, expectedOf, fixedOf, memberKeys, memberReading, nowOf, selectNode, splitKey, testGroup, testNode, testUrlOf, unfixGroup, useProxies } from '@/stores/proxies';
import { useSettings, useUi } from '@/stores/settings';
import { Badge, Button, cx, Empty, IconButton, Select, Toolbar } from '@/ui';
import { toast } from '@/ui/toast';
import { groupKind, isEmptyGroup, searchText, sectionsOf, sortKeys, statsOf } from './logic';
import { prx, useNodeName } from './messages';
import { Lat, NodeGrid, usePressed, useSettled } from './NodeGrid';
import type { NodeTarget } from './NodeSheet';

/** One button for "test" and "stop": the place does not change while the pool runs. */
export function TestButton({ onTest, label, primary }: { onTest: () => void; label: string; primary?: boolean }) {
  const t = useM(prx); const progress = useProxies((s) => s.progress);
  return progress ? <Button icon={Square} className="prx-stop num" onClick={cancelTests}>{t.stop(progress.done, progress.total)}</Button> : <Button icon={Gauge} variant={primary ? 'primary' : 'soft'} onClick={onTest}>{label}</Button>;
}
const NONE: string[] = [];

export function GroupDetail({ g, query, test, phone, elsewhere, onBack, onJump, onOpen, onInfo, onOptions }: { g: ProxyGroup; query: string; test: (s: string) => boolean; phone: boolean; elsewhere: string[]; onBack: () => void; onJump: () => void; onOpen: (g: string) => void; onInfo: (x: NodeTarget) => void; onOptions: () => void }) {
  const t = useM(prx); const show = useNodeName(); const write = useCanWrite(); const name = g.name;
  const nodes = useProxies((s) => s.nodes); const index = useProxies((s) => s.index); const testing = useProxies((s) => s.testing); const busy = useProxies((s) => !!s.progress); const pendingName = useProxies((s) => s.pending[name]);
  const { proxySort, hideDead, favorites, toggleFavorite, set } = useSettings(); const testUrl = useSettings((s) => s.testUrl);
  const [split] = useUi('proxies.split', false); const [shut, setShut] = useUi<string[]>('proxies.shutSections', NONE); const [showDead, setShowDead] = useState('');
  const conns = useConnections((s) => s.active.reduce((n, c) => n + (c.chains.includes(name) ? 1 : 0), 0));
  const pressed = usePressed();

  const kind = groupKind(g.type); const pins = kind === 'auto' || kind === 'fallback'; const url = testUrlOf(g); const fixed = fixedOf(g); const now = nowOf(g); const fav = favorites.includes(name);
  const view = useMemo(() => ({ nodes, index }), [nodes, index]); const members = memberKeys(g, index);
  const chain = chainKeys(view, name); const current = chain[1]; const leaf = chain.at(-1)!; const stats = useMemo(() => statsOf(view, members, url), [view, members, url]);
  const reading = current ? memberReading(view, current, url) : { ms: undefined, other: undefined };
  const pinnedKey = fixed ? members[g.all.indexOf(fixed)] : undefined; const hiding = hideDead && showDead !== name;

  const fresh = useMemo(() => {
    let keys = members; if (query) { const hit = members.filter((k) => test(searchText(k, nodes[k]))); keys = hit.length || !test(name) ? hit : members; }
    const found = keys.length; if (hiding) keys = keys.filter((k) => k === current || k === pinnedKey || memberReading(view, k, url).ms !== 0);
    return { keys: sortKeys(view, keys, url, proxySort, new Set(favorites)), dead: found - keys.length };
  }, [members, query, test, nodes, name, hiding, current, pinnedKey, view, url, proxySort, favorites]);
  const { keys, dead } = useSettled(fresh, () => busy || pressed.down.current, [name, query, proxySort, hiding, favorites.join(), url, testUrl, members.length].join('\n'));
  const sections = useMemo(() => { const s = split ? sectionsOf(view, keys) : []; return s.length > 1 ? s : [{ id: '', keys }]; }, [split, keys, index]); // eslint-disable-line
  const collapsed = useMemo(() => new Set(query ? [] : shut), [shut, query]);
  const pick = (k: string) => {
    const n = splitKey(k).name; const first = members[g.all.indexOf(n)];
    if (first && first !== k) toast(t.firstSame(n, splitKey(first).provider ?? ''));
    void selectNode(name, n);
  };
  const title = (id: string) => (id === 'groups' ? t.secGroups : id === 'config' ? t.secConfig : id.slice(2));

  return (
    <section className="prx-detail" onPointerDownCapture={pressed.onPointerDown} aria-label={name}>
      <Toolbar>
        {phone && <IconButton icon={ArrowLeft} label={t.back} className="prx-back" onClick={onBack} />}
        {phone ? <button type="button" className="prx-title" onClick={onJump} aria-label={`${t.jump}. ${name}`}><h2 className="truncate">{name}</h2><ChevronsUpDown size={15} /></button> : <div className="prx-title"><h2 className="truncate" title={name}>{name}</h2><Badge>{t[kind]}</Badge></div>}
        {!phone && <IconButton icon={Star} label={fav ? t.delFav : t.addFav} active={fav} onClick={() => toggleFavorite(name)} />}
        {write && !isEmptyGroup(g) && <TestButton label={phone ? t.test : t.testGroup} primary onTest={() => void testGroup(name)} />}
      </Toolbar>

      <div className="prx-head">
        {chain.length > 1 && <div className="prx-chain" aria-label={t.route}>
          {chain.slice(1).map((k, i) => { const isLast = i === chain.length - 2; const n = show(splitKey(k).name); const inner = <span className="truncate">{n}</span>; return <span key={k} className="prx-hop">{i > 0 && <ChevronRight size={14} aria-hidden />}{isLast && k === leaf && !('all' in (nodes[k] ?? {})) ? <button type="button" className="prx-chip is-leaf" onClick={() => onInfo({ key: k, group: i === 0 ? name : chain[i]!, url, expected: expectedOf(g) })}>{inner}</button> : <button type="button" className="prx-chip" onClick={() => onOpen(k)}>{inner}</button>}</span>; })}
          <Lat ms={reading.ms} other={reading.other} testing={!!current && testing.has(current)} onTest={write && current ? () => void testNode(current, url, expectedOf(g)) : undefined} />
        </div>}
        <div className="prx-facts">
          <span className="num">{phone && `${t[kind]}. `}{stats.ok + stats.dead > 0 ? [t.alive(stats.ok, stats.total), stats.dead > 0 && t.deadN(stats.dead), stats.unknown > 0 && t.unknownN(stats.unknown)].filter(Boolean).join(', ') : `${t.nodes(stats.total)}, ${t.untested}`}</span>
          <a className="prx-link num" href={href('connections', { via: name })}><ArrowLeftRight size={15} />{t.conns}: {int(conns)}</a>
          {phone && <IconButton icon={Star} label={fav ? t.delFav : t.addFav} active={fav} onClick={() => toggleFavorite(name)} />}
        </div>
        {isEmptyGroup(g) ? <p className="prx-note">{t.emptyGroup}</p> : kind === 'balance' ? <p className="prx-note">{t.lbHint}</p> : pins && (
          <div className={cx('prx-pin', fixed && 'is-pinned')}>
            <span>{fixed ? (now && now !== fixed ? t.pinnedDead(fixed, now) : t.pinnedTo(fixed)) : kind === 'auto' ? (write ? t.autoHint : t.autoRead) : write ? t.fbHint : t.fbRead}</span>
            {fixed && write && <Button icon={PinOff} onClick={() => void unfixGroup(name)}>{t.unpin}</Button>}
          </div>)}
      </div>

      <div className="prx-tools">
        <Select label={t.sort} value={proxySort} onChange={(v) => set({ proxySort: v })} options={[{ value: 'config', label: t.sConfig }, { value: 'latency', label: t.sLatency }, { value: 'name', label: t.sName }]} />
        <IconButton icon={SlidersHorizontal} label={t.view} onClick={onOptions} />
        {dead > 0 && <span className="muted num">{t.hiddenDead(dead)}<Button variant="ghost" onClick={() => setShowDead(name)}>{t.show}</Button></span>}
      </div>

      {keys.length ? <NodeGrid key={name} sections={sections} url={url} label={name} selected={kind === 'balance' ? undefined : current} pinned={pinnedKey} pendingName={pendingName} action={!write || kind === 'balance' || isEmptyGroup(g) ? null : pins ? 'pin' : 'select'} write={write}
        collapsed={collapsed} onToggle={(id) => setShut(shut.includes(id) ? shut.filter((x) => x !== id) : [...shut, id])} sectionTitle={title}
        onPick={pick} onTest={(k) => void testNode(k, url, expectedOf(g))} onInfo={(k) => onInfo({ key: k, group: name, url, expected: expectedOf(g) })} />
        : <Empty icon={SearchX} title={t.noMatch} action={elsewhere.length ? <Button onClick={() => onOpen(elsewhere[0]!)}>{elsewhere[0]}</Button> : undefined}>{elsewhere.length ? t.elsewhere(elsewhere.length) : undefined}</Empty>}
    </section>
  );
}
