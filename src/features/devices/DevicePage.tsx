import { ArrowLeft, MonitorSmartphone, Pencil } from 'lucide-react';
import { useMemo, useState } from 'react';
import { href, navigate, type Route } from '@/app/router';
import { common, useM } from '@/i18n';
import { ago, bytes, duration, int, percent, speed } from '@/lib/format';
import { deviceStats, speedSeries, useDeviceStats } from '@/stores/deviceStats';
import { Button, Card, cx, Empty, PageHeader } from '@/ui';
import { Meter, TimeChart } from '@/ui/charts';
import { VirtualList } from '@/ui/VirtualList';
import { ShareBar, useExitLook } from './Exits';
import { AttachForm, NameForm } from './forms';
import { m } from './messages';
import { type Device, isTunAddress, type SiteRow, sitesOf } from './model';

const link = (route: Route, params: Record<string, string>) => ({ href: href(route, params), onClick: (e: React.MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); navigate(route, params); } });

export function DevicePage({ d }: { d: Device }) {
  const t = useM(m); const c = useM(common); const look = useExitLook(); const tick = useDeviceStats((s) => s.tick); const since = useDeviceStats((s) => s.since);
  const [exit, setExit] = useState(''); const [form, setForm] = useState<'name' | 'attach' | null>(null);
  const series = useMemo(() => speedSeries(d.ips), [tick, d.ips.join()]); // eslint-disable-line
  const picked = d.exits.some((e) => e.exit === exit) ? exit : '';
  const sites = useMemo(() => sitesOf(deviceStats(), d.ips, picked), [tick, d.ips.join(), picked]); // eslint-disable-line
  const blocked = useMemo(() => sitesOf(deviceStats(), d.ips, 'REJECT').sort((a, b) => b.last - a.last), [tick, d.ips.join()]); // eslint-disable-line
  const direct = d.exits.find((e) => e.exit === 'DIRECT'); const attach = !d.router && !d.named && d.ips[0]!.includes(':');
  const max = sites[0] ? sites[0].up + sites[0].down : 0;
  const siteLine = (s: SiteRow, kind: 'site' | 'blocked') => (
    <a className="dev-site" {...link('connections', { device: d.key, host: s.site, tab: kind === 'blocked' ? 'closed' : '' })}>
      <span className="dev-site-a"><span className="truncate" title={s.site}>{s.site}</span><span className="num">{kind === 'blocked' ? t.attempts(s.count) : bytes(s.up + s.down)}</span></span>
      <span className="dev-site-b muted"><span className="truncate">{kind === 'blocked' ? s.rule.replace(',', ' ') : s.exits.map(look.name).join(', ')}</span><span className="num">{kind === 'blocked' ? ago(s.last) : t.conns(s.count)}</span></span>
      {kind === 'site' && <Meter value={s.up + s.down} max={max} color={s.exits.length === 1 ? look.color(s.exits[0]!) : 'var(--idle)'} />}
    </a>);
  return (
    <div className="dev-page">
      <a className="dev-back" {...link('devices', {})}><ArrowLeft size={16} />{t.back}</a>
      <PageHeader title={d.name} meta={d.active ? t.online : d.lastSeen ? t.seen(ago(d.lastSeen)) : t.never} actions={<>
        {!d.router && <Button icon={Pencil} onClick={() => setForm('name')}>{d.named ? t.rename : t.name}</Button>}{attach && <Button onClick={() => setForm('attach')}>{t.attach}</Button>}</>} />
      {d.router || isTunAddress(d.ips[0]!) ? <p className="muted dev-sub">{d.router ? t.routerHint : t.tunHint}</p> : (d.named || d.ips.length > 1) && <p className="muted dev-sub mono wrap-any">{d.ips.join(', ')}</p>}
      <nav className="dev-links" aria-label={c.actions}><a {...link('connections', { device: d.key })}>{t.openConns}: {int(d.active)}</a><a {...link('analytics', { device: d.key })}>{t.history}</a><a {...link('diagnostics', { device: d.key })}>{t.why}</a></nav>
      {!d.lastSeen ? <Empty icon={MonitorSmartphone} title={t.never}>{t.emptyText}</Empty> : <>
        <dl className="dev-facts num"><div><dt>{t.now}</dt><dd><span><i className="dev-d">↓</i>{speed(d.downSpeed)}</span><span><i className="dev-u">↑</i>{speed(d.upSpeed)}</span></dd></div><div><dt>{t.downloaded}</dt><dd>{bytes(d.down)}</dd></div><div><dt>{t.uploaded}</dt><dd>{bytes(d.up)}</dd></div><div><dt>{t.connsAll}</dt><dd>{int(d.count)}</dd></div><div><dt>{t.direct}</dt><dd>{direct ? t.exitLine(direct.count, bytes(direct.up + direct.down)) : c.none}</dd></div></dl>
        <div className="dev-grid">
          <Card title={t.speed} className="dev-wide">{series.times.length > 1 ? <TimeChart label={t.speed} times={series.times} height={180} format={speed} series={[{ name: t.down, color: 'var(--c1)', values: series.down }, { name: t.up, color: 'var(--c2)', values: series.up }]} /> : <p className="muted dev-wait">{t.chartWait}</p>}</Card>
          <div className="col dev-left">
            <Card title={t.exits}><ShareBar d={d} />
              <div className="dev-exits" role="radiogroup" aria-label={t.exits}>{[{ exit: '', count: d.count, up: d.up, down: d.down, share: 1 }, ...d.exits].map((e) => <button key={e.exit} type="button" role="radio" aria-checked={picked === e.exit} onClick={() => setExit(e.exit)} className={cx(picked === e.exit && 'is-on')}><i className="dot" style={{ background: e.exit ? look.color(e.exit) : 'transparent' }} /><span className="grow"><span className="wrap-any">{e.exit ? look.name(e.exit) : t.allExits}</span><span className="muted num">{t.exitLine(e.count, bytes(e.up + e.down))}</span></span><b className="num">{percent(e.share)}</b></button>)}</div>
              <p className="form-hint">{t.exitHint}</p></Card>
            <Card title={t.blocked}>{blocked.length ? <><div className="dev-sites">{blocked.slice(0, 30).map((s) => <div key={s.site}>{siteLine(s, 'blocked')}</div>)}</div><p className="form-hint">{t.blockedHint}</p></> : <p className="form-hint">{t.blockedNone}</p>}</Card>
          </div>
          <Card title={picked ? t.sitesVia(look.name(picked)) : t.sites} actions={picked && <Button variant="ghost" onClick={() => setExit('')}>{t.allExits}</Button>}>
            {sites.length ? <div className="dev-sites"><VirtualList items={sites} keyOf={(s) => s.site} estimate={57} label={t.sites} render={(s) => siteLine(s, 'site')} /></div> : <p className="muted">{t.noSites}</p>}
            {d.trimmed && <p className="form-hint">{t.trimmed}</p>}</Card>
        </div>
        {since > 0 && <p className="form-hint dev-since"><Since /></p>}</>}
      {form === 'name' && <NameForm device={d} onClose={() => setForm(null)} />}{form === 'attach' && <AttachForm device={d} onClose={() => setForm(null)} onNew={() => setForm('name')} />}
    </div>
  );
}
export function Since() { const t = useM(m); const since = useDeviceStats((s) => s.since); useDeviceStats((s) => s.tick); return since ? <>{t.since(duration(Math.max(1000, Date.now() - since)))}</> : null; }
