import { ArrowLeftRight, Gauge, Pin, Star } from 'lucide-react';
import { useMemo } from 'react';
import { href } from '@/app/router';
import { useCanWrite } from '@/app/hooks';
import { useM } from '@/i18n';
import { ago, dateTime, quality } from '@/lib/format';
import { canTest, chainKeys, delayHistory, expectedOf, fixedOf, isAmbiguous, isGroup, memberKeys, memberReading, nowOf, readingOf, selectNode, splitKey, testNode, testUrlOf, useProxies } from '@/stores/proxies';
import { useSettings } from '@/stores/settings';
import { Button, cx, IconButton, KeyValues, Sheet } from '@/ui';
import { Lat } from './NodeGrid';
import { groupKind } from './logic';
import { prx, useNodeName } from './messages';

export interface NodeTarget { key: string; group?: string; url?: string; expected?: string }
export function NodeSheet({ target, onClose, onOpenGroup }: { target: NodeTarget | null; onClose: () => void; onOpenGroup: (g: string) => void }) {
  return target ? <Inner target={target} onClose={onClose} onOpenGroup={onOpenGroup} /> : null;
}
function Inner({ target, onClose, onOpenGroup }: { target: NodeTarget; onClose: () => void; onOpenGroup: (g: string) => void }) {
  const t = useM(prx); const show = useNodeName(); const write = useCanWrite(); const { nodes, index, groups, testing } = useProxies(); const { favorites, toggleFavorite } = useSettings();
  const { key } = target; const p = nodes[key]; const { provider, name } = splitKey(key); const g = target.group ? nodes[target.group] : undefined;
  const url = target.url || testUrlOf(g); const view = { nodes, index }; const reading = memberReading(view, key, url);
  const own = p?.extra?.[url]?.history; const list = own?.length ? own : target.url ? [] : delayHistory(p, g); const good = list.filter((h) => h.delay > 0).map((h) => h.delay); const max = Math.max(1, ...good);
  const member = useMemo(() => groups.filter((x) => { const q = nodes[x]; return isGroup(q) && memberKeys(q, index).includes(key); }), [groups, nodes, index, key]);
  const others = Object.keys(p?.extra ?? {}).filter((u) => u !== url).map((u) => ({ u, r: readingOf(p, u) })).filter((x) => x.r.ms !== undefined);
  const kind = isGroup(g) ? groupKind(g.type) : null; const canPick = write && isGroup(g) && kind !== 'balance'; const pins = kind === 'auto' || kind === 'fallback';
  const current = isGroup(g) && chainKeys(view, g.name)[1] === key; const done = pins ? fixedOf(g) === name && current : current && nowOf(g) === name;
  const yes = (v: boolean | undefined) => (v === undefined ? undefined : v ? t.yes : t.no); const fav = favorites.includes(name);
  if (!p) return null;
  return (
    <Sheet open onClose={onClose} title={show(name)} subtitle={isGroup(p) ? t[groupKind(p.type)] : [p.type, provider].filter(Boolean).join(' · ')}
      footer={<>{canPick && <Button variant="primary" icon={pins ? Pin : undefined} disabled={done} onClick={() => void selectNode(target.group!, name)}>{done ? (pins ? t.pinned : t.chosen) : pins ? t.pin : t.choose}</Button>}{write && canTest(key) && <Button icon={Gauge} busy={testing.has(key)} onClick={() => void testNode(key, url, target.url ? target.expected : expectedOf(g))}>{t.test}</Button>}<IconButton icon={Star} label={fav ? t.delFav : t.addFav} active={fav} onClick={() => toggleFavorite(name)} /></>}>
      <section className="prx-hist">
        <div className="row"><h3 className="grow">{t.history}</h3><Lat ms={reading.ms} other={reading.other} testing={testing.has(key)} /></div>
        {list.length ? <>
          <div className="prx-bars" role="img" aria-label={list.map((h) => (h.delay > 0 ? t.ms(h.delay) : t.noAnswer)).join(', ')}>{list.map((h, i) => <span key={i} title={`${dateTime(h.time)}: ${h.delay > 0 ? t.ms(h.delay) : t.noAnswer}`} className={cx('prx-bar', `is-${quality(h.delay)}`)}><b className="num">{h.delay > 0 ? h.delay : '×'}</b><i style={{ height: h.delay > 0 ? 4 + (h.delay / max) * 40 : 2 }} /></span>)}</div>
          <p className="muted num">{t.success(good.length, list.length)}{good.length > 0 && `, ${t.minAvg(Math.min(...good), Math.round(good.reduce((a, b) => a + b, 0) / good.length))}`}</p>
        </> : <p className="muted">{t.noHistory}</p>}
      </section>
      <KeyValues items={[
        [t.lastTest, reading.time && `${ago(reading.time)}${reading.other ? `. ${t.otherUrl}` : ''}`], [t.testUrl, url],
        ...(isGroup(p) ? [[t.route, chainKeys(view, key).slice(1).map((k) => splitKey(k).name).join(' → ') || t.spread]] as [string, string][] : [
          [t.protocol, p.type], [t.provider, provider || t.fromConfig], ['UDP', yes(p.udp)], ['XUDP', yes(p.xudp)], ['TCP Fast Open', yes(p.tfo)],
          [t.features, [p.uot && 'UDP over TCP', p.mptcp && 'MPTCP', p.smux && 'smux'].filter(Boolean).join(', ')], [t.via, p['dialer-proxy']], [t.iface, p.interface], [t.mark, p['routing-mark'] || ''],
        ] as [string, string | undefined][]),
      ]} />
      {isAmbiguous(index, name) && <p className="prx-note">{t.dup(index[name]!.length)}</p>}
      <a className="prx-link" href={href('connections', { via: name })}><ArrowLeftRight size={16} />{t.connsVia}</a>
      {isGroup(p) && <Button block onClick={() => onOpenGroup(key)}>{t.openGroup}</Button>}
      {others.length > 0 && <section className="prx-block"><h3>{t.otherUrls}</h3>{others.map(({ u, r }) => <div key={u} className="prx-url"><span className="wrap-any grow">{u}<small className="muted">{ago(r.time)}</small></span><Lat ms={r.ms} /></div>)}</section>}
      {member.length > 0 && <section className="prx-block"><h3>{t.inGroups}</h3><div className="prx-chips">{member.map((x) => <button key={x} type="button" className="prx-chip" onClick={() => onOpenGroup(x)}><span className="truncate">{x}</span></button>)}</div></section>}
    </Sheet>
  );
}
