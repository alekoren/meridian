import { ChevronDown, Inbox, RefreshCw, SearchX, Gauge } from 'lucide-react';
import { useMemo } from 'react';
import { useCanWrite } from '@/app/hooks';
import type { ProxyProvider } from '@/api/types';
import { useM } from '@/i18n';
import { ago, bytes, dateTime } from '@/lib/format';
import { canUpdate, nodeKey, testNode, testProvider, updateProvider, useProxies } from '@/stores/proxies';
import { useSettings, useUi } from '@/stores/settings';
import { Badge, Button, cx, Empty, IconButton } from '@/ui';
import { Meter } from '@/ui/charts';
import { realTime, searchText, sortKeys, statsOf, subscriptionView } from './logic';
import { prx } from './messages';
import { NodeGrid, usePressed, useSettled } from './NodeGrid';
import type { NodeTarget } from './NodeSheet';

const NO_SHUT: ReadonlySet<string> = new Set();
export function Providers({ query, test, onInfo }: { query: string; test: (s: string) => boolean; onInfo: (x: NodeTarget) => void }) {
  const t = useM(prx); const providers = useProxies((s) => s.providers); const [open, setOpen] = useUi('proxies.openProvider', '');
  const list = useMemo(() => (query ? providers.filter((p) => test(p.name) || p.proxies.some((n) => test(searchText(nodeKey(p.name, n.name), n)))) : providers), [providers, query, test]);
  if (!providers.length) return <Empty icon={Inbox} title={t.noSubs}>{t.noSubsHint}</Empty>;
  if (!list.length) return <Empty icon={SearchX} title={t.subNoMatch} />;
  return <div className="prx-subs">{list.map((p) => <Provider key={p.name} p={p} open={open === p.name} onToggle={() => setOpen(open === p.name ? '' : p.name)} query={query} test={test} onInfo={onInfo} />)}</div>;
}
function Provider({ p, open, onToggle, query, test, onInfo }: { p: ProxyProvider; open: boolean; onToggle: () => void; query: string; test: (s: string) => boolean; onInfo: (x: NodeTarget) => void }) {
  const t = useM(prx); const write = useCanWrite(); const nodes = useProxies((s) => s.nodes); const index = useProxies((s) => s.index); const busy = useProxies((s) => s.busyProviders.has(p.name)); const testing = useProxies((s) => !!s.progress); const error = useProxies((s) => s.providerErrors[p.name]);
  const testUrl = useSettings((s) => s.testUrl); const url = p.testUrl || testUrl; const at = realTime(p.updatedAt);
  const keys = useMemo(() => p.proxies.map((n) => nodeKey(p.name, n.name)), [p]); const stats = useMemo(() => statsOf({ nodes, index }, keys, url), [nodes, index, keys, url]);
  const s = subscriptionView(p.subscriptionInfo); const soon = !!s && !s.expired && s.days !== undefined && s.days <= 7; const tone = !s || s.ratio === undefined ? 'accent' : s.ratio >= 0.9 ? 'down' : s.ratio >= 0.7 ? 'fair' : 'accent';
  return (
    <section className="prx-prov">
      <div className="prx-prov-top">
        <button type="button" className="prx-prov-name" aria-expanded={open} title={open ? t.hideNodes : t.showNodes} onClick={onToggle}><ChevronDown size={17} className={cx('prx-chev', !open && 'is-shut')} /><h2 className="truncate">{p.name}</h2><Badge>{p.vehicleType}</Badge></button>
        {write && <div className="row"><IconButton icon={Gauge} label={`${t.test}: ${p.name}`} disabled={testing || !keys.length} onClick={() => void testProvider(p.name)} />{canUpdate(p) && <Button icon={RefreshCw} busy={busy} onClick={() => void updateProvider(p.name)}>{t.update}</Button>}</div>}
      </div>
      <div className="prx-prov-info num">
        <div><span>{t.nodes(stats.total)}</span><small className="muted">{stats.ok + stats.dead > 0 ? t.alive(stats.ok, stats.total) : t.untested}</small></div>
        <div className="prx-quota">{s ? <><span>{s.total ? t.used(bytes(s.used), bytes(s.total)) : t.usedOnly(bytes(s.used))}</span>{s.ratio !== undefined && <Meter value={s.ratio} max={1} color={`var(--${tone})`} />}<small className={s.exhausted ? 'prx-bad' : 'muted'}>{s.exhausted ? t.exhausted : s.left !== undefined ? t.left(bytes(s.left)) : t.noLimit}</small></> : <span className="muted">{p.vehicleType === 'File' ? t.fileInfo : p.vehicleType === 'Inline' ? t.inlineInfo : t.noInfo}</span>}</div>
        <div>{s && <span className={s.expired ? 'prx-bad' : soon ? 'prx-warn' : undefined}>{s.expire === undefined ? t.noExpiry : s.expired ? t.expired(dateTime(s.expire).slice(0, 10)) : t.expires(dateTime(s.expire).slice(0, 10), s.days!)}</span>}{p.vehicleType !== 'Inline' && <small className="muted" title={at ? dateTime(at) : undefined}>{at ? t.updated(ago(at)) : t.neverUpdated}</small>}</div>
      </div>
      {error && <p className="prx-error" role="alert">{t.updateFailed(error)}</p>}
      {open && <ProviderNodes p={p} keys={keys} url={url} query={query} test={test} onInfo={onInfo} write={write} />}
    </section>
  );
}
function ProviderNodes({ p, keys, url, query, test, onInfo, write }: { p: ProxyProvider; keys: string[]; url: string; query: string; test: (s: string) => boolean; onInfo: (x: NodeTarget) => void; write: boolean }) {
  const t = useM(prx); const nodes = useProxies((s) => s.nodes); const index = useProxies((s) => s.index); const busy = useProxies((s) => !!s.progress); const sort = useSettings((s) => s.proxySort); const favorites = useSettings((s) => s.favorites); const pressed = usePressed();
  const fresh = useMemo(() => { const hit = query ? keys.filter((k) => test(searchText(k, nodes[k]))) : keys; return sortKeys({ nodes, index }, hit.length ? hit : keys, url, sort, new Set(favorites)); }, [keys, query, test, nodes, index, url, sort, favorites]);
  const shown = useSettled(fresh, () => busy || pressed.down.current, [p.name, query, sort, favorites.join(), url, keys.length].join('\n')); const sections = useMemo(() => [{ id: '', keys: shown }], [shown]);
  if (!keys.length) return <p className="muted">{t.noNodes}</p>;
  return <div onPointerDownCapture={pressed.onPointerDown}><NodeGrid sections={sections} url={url} label={p.name} action={null} write={write} collapsed={NO_SHUT} onPick={() => {}} onTest={(k) => void testNode(k, url, p.expectedStatus)} onInfo={(k) => onInfo({ key: k, url, expected: p.expectedStatus })} /></div>;
}
