import { ArrowDown, ArrowUp, ChevronRight, CircleAlert, LayoutDashboard, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCanWrite, useDeviceName, usePolling } from '@/app/hooks';
import { navMsgs } from '@/app/nav';
import { href } from '@/app/router';
import { useM } from '@/i18n';
import { bytes, clock, int, speed } from '@/lib/format';
import { setPaused, useConnections } from '@/stores/connections';
import { changeMode } from '@/stores/pending';
import { loadProxies, memberReading, resolveLeaf, testUrlOf, useProxies } from '@/stores/proxies';
import { loadRules, useRules } from '@/stores/rules';
import { useSession } from '@/stores/session';
import { useSettings, useUi } from '@/stores/settings';
import { useTraffic } from '@/stores/traffic';
import { Button, Card, Dot, Empty, IconButton, PageHeader, Segmented, Sheet, Skeleton, Switch } from '@/ui';
import { Sparkline } from '@/ui/charts';
import { Groups } from './Groups';
import { IpCheck } from './IpCheck';
import { findIssues, type Issue } from './issues';
import { aggregate, type Live, type LiveRow, moveWidget, orderWidgets, pickGroups, WIDGETS, type WidgetId } from './live';
import { LiveChart } from './LiveChart';
import { ovw } from './messages';
import './overview.css';

type Mode = 'rule' | 'global' | 'direct';
export default function Overview() {
  const t = useM(ovw); const nav = useM(navMsgs); const status = useSession((s) => s.status); const configs = useSession((s) => s.configs); const backend = useSession((s) => s.backends.find((b) => b.id === s.activeId)); const mode = String(configs?.mode ?? 'rule').toLowerCase();
  const { overviewWidgets, overviewHidden, favorites } = useSettings((s) => s); const [edit, setEdit] = useState(false); const [chosen, setChosen] = useUi<string[] | null>('overview.groups', null);
  const { map, nodes, index, groups, providers, loaded } = useProxies((s) => s); const rules = useRules((s) => s.providers); const nameOf = useDeviceName(); const paused = useConnections((s) => s.paused); const connsLoaded = useConnections((s) => s.loaded);
  const [live, hold] = useLive(nameOf); const [now, setNow] = useState(Date.now); usePolling(() => setNow(Date.now()), 60_000);
  useEffect(() => { if (status === 'online' && !useRules.getState().loaded) void loadRules(); }, [status]);
  // The light refresh in Groups brings no latency, and the warnings must not wait for the Proxies page.
  usePolling(() => { if (!useProxies.getState().progress) void loadProxies(); }, 60_000, status === 'online');
  const shown = useMemo(() => pickGroups({ groups, hidden: (g) => { const p = map[g]; return !!p && 'hidden' in p && !!p.hidden; }, favorites, chosen, mode }), [groups, map, favorites, chosen, mode]);
  const issues = useMemo(() => findIssues({ status, hasSecret: !backend || backend.demo ? null : !!backend.secret, providers, ruleProviders: rules, now, exits: mode === 'direct' ? [] : shown.map((g) => ({ group: g, leaf: resolveLeaf(map, g), delay: memberReading({ nodes, index }, g, testUrlOf(map[g])).ms })) }), [status, backend, providers, rules, now, shown, map, nodes, index, mode]);
  const order = orderWidgets(overviewWidgets).filter((w) => !overviewHidden.includes(w));
  const busiest = live?.devices.find((d) => d.rate >= 1024); const bad = status === 'lost' || status === 'failed'; const online = live?.devices.filter((d) => d.key !== nameOf('')).length ?? 0;
  const meta = <span className="ovw-verdict"><Dot tone={bad ? 'down' : status !== 'online' ? 'idle' : issues.some((i) => i.tone === 'down') ? 'down' : issues.length ? 'fair' : 'good'} /><span>{[bad ? t.lost : status !== 'online' ? t.connecting : issues.length ? t.warn(issues.length) : t.ok, ...(status === 'online' && live ? [t.online(online), busiest ? t.most(busiest.key) : t.quiet] : [])].join(' · ')}</span></span>;
  const widget = (id: WidgetId) => id === 'traffic' ? <Traffic /> : id === 'core' ? <Core mode={mode as Mode} conns={live?.conns} /> : id === 'groups' ? <Groups shown={shown} chosen={chosen} setChosen={setChosen} loads={live?.groups ?? EMPTY} mode={mode} />
    : id === 'ip' ? <IpCheck /> : <Tops title={id === 'devices' ? t.devices : t.sites} rows={id === 'devices' ? live?.devices : live?.sites} kind={id} ready={connsLoaded} />;
  return (
    <div className="ovw">
      <PageHeader title={nav.overview} meta={meta} actions={<IconButton icon={SlidersHorizontal} label={t.setup} onClick={() => setEdit(true)} />} />
      {issues.length > 0 && <Attention issues={issues} />}
      {paused && <div className="ovw-paused"><span className="grow">{t.paused}</span><Button onClick={() => setPaused(false)}>{t.resume}</Button></div>}
      {loaded || status !== 'idle' ? <div className="ovw-flow" onPointerDown={hold}>{order.map((w) => <div key={w} className={`ovw-w ovw-${w}`}>{widget(w)}</div>)}</div> : null}
      {!order.length && <Card><Empty icon={LayoutDashboard} title={t.allHidden} action={<Button onClick={() => setEdit(true)}>{t.setup}</Button>} /></Card>}
      <Arrange open={edit} onClose={() => setEdit(false)} />
    </div>
  );
}
const EMPTY: Live['groups'] = new Map();
/** Shares one aggregation between all widgets. `hold` keeps the order until the finger or button is up, wherever that happens. */
function useLive(nameOf: (ip: string) => string): [Live | null, () => void] {
  const [live, setLive] = useState<Live | null>(null); const held = useRef(false);
  useEffect(() => { let last: unknown = null; const run = () => { const s = useConnections.getState(); if (!s.loaded) { last = null; setLive(null); return; } if (s.active === last) return; last = s.active; setLive((p) => aggregate(s.active, nameOf, p, held.current)); }; setLive(null); run(); return useConnections.subscribe(run); }, [nameOf]);
  return [live, useCallback(() => {
    held.current = true;
    const off = () => { held.current = false; removeEventListener('pointerup', off, true); removeEventListener('pointercancel', off, true); };
    addEventListener('pointerup', off, true); addEventListener('pointercancel', off, true);
  }, [])];
}

function Attention({ issues }: { issues: Issue[] }) {
  const t = useM(ovw); const [all, setAll] = useState(false); const list = all ? issues : issues.slice(0, 3);
  const text = (i: Issue) => ({ lost: () => t.iLost, noSecret: () => t.iNoSecret, subExpired: () => t.iSubExpired(i.name), subExpires: () => t.iSubExpires(i.name, i.n!), subOut: () => t.iSubOut(i.name), subLow: () => t.iSubLow(i.name, i.n!), provEmpty: () => t.iProvEmpty(i.name), provDead: () => t.iProvDead(i.name, i.n!), provStale: () => t.iProvStale(i.name, i.n!), rulesEmpty: () => t.iRulesEmpty(i.name), exitDown: () => t.iExitDown(i.name, i.groups!.join(', ')) })[i.kind]();
  return (
    <section className="ovw-attn" aria-label={t.attention}>
      {list.map((i) => <a key={i.id} href={href(...i.to)} className={`is-${i.tone}`}>{i.tone === 'fair' ? <CircleAlert size={18} /> : <TriangleAlert size={18} />}<span className="grow wrap-any">{text(i)}</span><span className="ovw-fix">{t.fix}<ChevronRight size={16} /></span></a>)}
      {issues.length > 3 && <Button variant="ghost" onClick={() => setAll(!all)}>{all ? t.less : t.more(issues.length - 3)}</Button>}
    </section>
  );
}

function Traffic() {
  const t = useM(ovw); const { times, down, up, now } = useTraffic((s) => s); const [span, setSpan] = useUi<'1' | '5' | '10'>('overview.span', '1', ['1', '5', '10']); const [pick, setPick] = useState<number | null>(null); const secs = Number(span) * 60;
  const stale = useSession((s) => s.status !== 'online'); const last = stale && times.length ? clock(times.at(-1)!) : t.now; const i = pick == null ? -1 : times.indexOf(pick); const d = i < 0 ? now.down : down[i]!; const u = i < 0 ? now.up : up[i]!; const from = (times.at(-1) ?? 0) - secs * 1000; let pd = 0; let pu = 0; times.forEach((x, k) => { if (x >= from) { pd = Math.max(pd, down[k]!); pu = Math.max(pu, up[k]!); } }); const when = i < 0 ? last : clock(times[i]!);
  return (
    <Card className="ovw-trafficcard">
      <div className="ovw-thead">
        <h2 className="sr-only">{t.traffic}</h2>
        <div className="ovw-speed"><span><ArrowDown size={15} style={{ color: 'var(--c1)' }} />{t.down}, {when}</span><strong className="num">{times.length ? speed(d) : '–'}</strong></div>
        <div className="ovw-speed"><span><ArrowUp size={15} style={{ color: 'var(--c2)' }} />{t.up}<em className="ovw-when">, {when}</em></span><strong className="num">{times.length ? speed(u) : '–'}</strong></div>
        <Segmented label={t.window} value={span} onChange={setSpan} options={(['1', '5', '10'] as const).map((v) => ({ value: v, label: t.min(Number(v)) }))} />
      </div>
      {times.length ? <LiveChart times={times} down={down} up={up} span={secs} pick={i < 0 ? null : pick} onPick={setPick} label={t.chart} valueText={`${when}: ${t.down} ${speed(d)}, ${t.up} ${speed(u)}`} tick={(s) => (s < 60 ? t.minusS(s) : t.minus(s / 60))} nowLabel={last} /> : <div className="ovw-chart ovw-wait"><Skeleton h="100%" /><span className="sr-only">{t.waiting}</span></div>}
      <p className="ovw-peak muted num">{t.peak(speed(pd), speed(pu))}</p>
    </Card>
  );
}

function Core({ mode, conns }: { mode: Mode; conns: number | undefined }) {
  const t = useM(ovw); const write = useCanWrite(); const configs = useSession((s) => s.configs); const version = useSession((s) => s.version); const memory = useTraffic((s) => s.now.memory); const mem = useTraffic((s) => s.memory); const total = useTraffic((s) => s.total); const ct = useConnections((s) => (s.loaded ? s.downloadTotal : null)); const cu = useConnections((s) => s.uploadTotal); const [busy, setBusy] = useState(false);
  const down = total?.down ?? ct; const up = total?.up ?? cu; const names = { rule: t.rule, global: t.global, direct: t.direct };
  const cap = configs && ([configs.tun?.enable && `TUN${configs.tun.stack ? `,\u00a0${configs.tun.stack}` : ''}`, configs['tproxy-port'] > 0 && `TProxy\u00a0:${configs['tproxy-port']}`, configs['redir-port'] > 0 && `Redir\u00a0:${configs['redir-port']}`].filter(Boolean).join(' · ') || t.tunOff);
  return (
    <Card title={t.core} className="ovw-corecard">
      {!configs ? <Skeleton h={34} /> : write ? <div aria-busy={busy}><Segmented block label={t.mode} value={mode} onChange={(v) => { if (v === mode || busy) return; setBusy(true); void changeMode(v).finally(() => setBusy(false)); }} options={(['rule', 'global', 'direct'] as const).map((v) => ({ value: v, label: names[v] }))} /></div> : <b>{names[mode] ?? mode}</b>}
      <p className={`ovw-modehint ${mode === 'rule' ? 'muted' : 'is-off'}`}>{mode === 'global' ? t.modeGlobal : mode === 'direct' ? t.modeDirect : t.modeRule}</p>
      <dl className="ovw-facts">
        <div><dt>{t.capture}</dt><dd>{configs ? <a href={href('core')}>{cap}</a> : '–'}</dd></div>
        <div><dt>{t.conns}</dt><dd><a href={href('connections')} className="num">{conns == null ? '–' : int(conns)}</a></dd></div>
        <div><dt>{t.memory}</dt><dd className="num">{memory ? <><span className="ovw-spark"><Sparkline values={mem.filter((x) => x > 0).slice(-60)} height={18} fill={false} color="var(--muted)" /></span>{bytes(memory)}</> : '–'}</dd></div>
        <div><dt>{t.totals}</dt><dd className="num">{down == null ? '–' : <span className="ovw-tot"><span>↓ {bytes(down)}</span> <span>↑ {bytes(up)}</span></span>}</dd></div>
        <div><dt>{t.version}</dt><dd><a href={href('core')} className="truncate">{version || '–'}</a></dd></div>
      </dl>
    </Card>
  );
}

const TopRow = memo(function TopRow({ r, kind, max }: { r: LiveRow; kind: 'devices' | 'sites'; max: number }) {
  const t = useM(ovw); const via = r.exit === 'DIRECT' ? t.directly : r.exit.startsWith('REJECT') ? t.blocked : r.exit; const v = r.rate || 0; const nameOf = useDeviceName(); const core = r.key === nameOf('');
  return <a className="ovw-top" href={kind === 'devices' ? href('connections', { device: core ? 'core' : r.key }) : href('connections', { host: r.key })}><span className="truncate ovw-tname" title={r.key}>{r.key}</span><b className="num">{v >= 1 ? speed(v) : bytes(r.bytes)}</b><small className="truncate muted">{kind === 'devices' ? `${via}, ${t.cs(r.conns)}` : `${via}, ${r.device}`}</small><i className="ovw-bar" aria-hidden><i style={{ transform: `scaleX(${max ? Math.min(1, v / max) : 0})` }} /></i></a>;
});
function Tops({ title, rows, kind, ready }: { title: string; rows: LiveRow[] | undefined; kind: 'devices' | 'sites'; ready: boolean }) {
  const t = useM(ovw); const list = rows?.slice(0, 6) ?? []; const max = Math.max(0, ...list.map((r) => r.rate));
  return <Card title={title} flush actions={<a className="ovw-all" href={href(kind === 'devices' ? 'devices' : 'connections')}>{t.all}<ChevronRight size={16} /></a>}>{!ready || !rows ? <div className="ovw-skel">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={32} />)}</div> : !list.length ? <p className="ovw-none muted">{t.noConns}</p> : list.map((r) => <TopRow key={r.key} r={r} kind={kind} max={max} />)}</Card>;
}

function Arrange({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useM(ovw); const { overviewWidgets, overviewHidden, set } = useSettings((s) => s); const order = orderWidgets(overviewWidgets); const names: Record<WidgetId, string> = { traffic: t.traffic, core: t.core, groups: t.groups, devices: t.devices, sites: t.sites, ip: t.ip };
  return (
    <Sheet open={open} onClose={onClose} title={t.setup} subtitle={t.setupHint} footer={<><Button disabled={!overviewHidden.length && order.every((w, i) => w === WIDGETS[i])} onClick={() => set({ overviewWidgets: [], overviewHidden: [] })}>{t.resetBtn}</Button><Button variant="primary" onClick={onClose}>{t.doneBtn}</Button></>}>
      <ul className="ovw-arrange">{order.map((w, i) => <li key={w} className={overviewHidden.includes(w) ? 'is-hidden' : undefined}><span className="grow truncate">{names[w]}</span><IconButton icon={ArrowUp} label={t.upBtn(names[w])} disabled={!i} onClick={() => set({ overviewWidgets: moveWidget(order, w, -1) })} /><IconButton icon={ArrowDown} label={t.downBtn(names[w])} disabled={i === order.length - 1} onClick={() => set({ overviewWidgets: moveWidget(order, w, 1) })} /><Switch label={t.showBtn(names[w])} checked={!overviewHidden.includes(w)} onChange={(v) => set({ overviewHidden: v ? overviewHidden.filter((x) => x !== w) : [...overviewHidden, w] })} /></li>)}</ul>
    </Sheet>
  );
}
