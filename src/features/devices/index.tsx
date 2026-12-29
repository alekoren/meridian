import { EllipsisVertical, Link2, MonitorSmartphone, Pencil, SearchX } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDeviceName, useFilter } from '@/app/hooks';
import { href, navigate, useParam } from '@/app/router';
import { common, useM } from '@/i18n';
import { ago, bytes, speed } from '@/lib/format';
import { useConnections } from '@/stores/connections';
import { deviceStats, useDeviceStats } from '@/stores/deviceStats';
import { useSettings, useUi } from '@/stores/settings';
import { Button, Dot, Empty, IconButton, Menu, PageHeader, SearchField, Select, Skeleton, Toolbar } from '@/ui';
import { VirtualList } from '@/ui/VirtualList';
import { DevicePage, Since } from './DevicePage';
import { ExitSummary } from './Exits';
import { AttachForm, NameForm } from './forms';
import { m } from './messages';
import { addressesOf, type Device, type DeviceSort, isTunAddress, keepOrder, mergeDevices, sitesOf, sortDevices } from './model';
import './devices.css';

export default function Page() {
  const t = useM(m); const c = useM(common); const [ip] = useParam('ip');
  const loaded = useConnections((s) => s.loaded); const tick = useDeviceStats((s) => s.tick); const names = useSettings((s) => s.deviceNames); const own = useDeviceName()('');
  const all = useMemo(() => mergeDevices(deviceStats(), names, own), [tick, names, own]); // eslint-disable-line
  if (ip) {
    const want = addressesOf(ip, names); const d = all.find((x) => x.ips.some((a) => want.has(a)));
    return <DevicePage key={ip} d={d ?? { key: ip, name: ip, ips: [ip], router: false, named: false, up: 0, down: 0, count: 0, active: 0, upSpeed: 0, downSpeed: 0, firstSeen: 0, lastSeen: 0, exits: [], trimmed: false }} />;
  }
  return <>
    <PageHeader title={t.title} meta={loaded && all.length > 0 ? t.meta(all.filter((d) => d.active).length, all.length) : undefined} />
    {!loaded ? <div className="col">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} h={92} r={14} />)}</div> : !all.length ? <Empty icon={MonitorSmartphone} title={t.empty}>{t.emptyText}</Empty> : <DeviceList all={all} c={c} />}
  </>;
}
function DeviceList({ all, c }: { all: Device[]; c: { actions: string } }) {
  const t = useM(m); const [sort, setSort] = useUi<DeviceSort>('dev.sort', 'traffic', ['speed', 'traffic', 'connections', 'name']); const [q, setQ] = useState(''); const f = useFilter(q);
  const [form, setForm] = useState<{ d: Device; kind: 'name' | 'attach' } | null>(null);
  const touched = useRef(0); const last = useRef<{ key: string; order: string[]; at: number }>({ key: '', order: [], at: 0 });
  const touch = useCallback(() => { touched.current = Date.now(); }, []);
  useEffect(() => { addEventListener('scroll', touch, { passive: true }); return () => removeEventListener('scroll', touch); }, [touch]);
  const list = useMemo(() => {
    const found = sortDevices(all.filter((d) => f.test([d.name, ...d.ips].join('\n'))), sort); const p = last.current; const now = Date.now(); const key = `${sort}\n${q}`;
    // Live values change every second: reorder at most every 5 s and never while the user is touching or scrolling the list.
    if (p.key === key && (now - touched.current < 2000 || now - p.at < 5000)) { const kept = keepOrder(p.order, found, (d) => d.key); last.current = { ...p, order: kept.map((d) => d.key) }; return kept; }
    last.current = { key, order: found.map((d) => d.key), at: now }; return found;
  }, [all, f, sort, q]);
  return (
    <>
      <Toolbar><SearchField value={q} onChange={setQ} placeholder={t.search} /><Select className="dev-sort" label={t.sort} value={sort} onChange={setSort} options={[{ value: 'traffic', label: t.byTraffic }, { value: 'speed', label: t.bySpeed }, { value: 'connections', label: t.byConns }, { value: 'name', label: t.byName }]} /></Toolbar>
      {!list.length ? <Empty icon={SearchX} title={t.notFound} action={<Button onClick={() => setQ('')}>{t.clear}</Button>} />
        : <div className="dev-list" onPointerDown={touch} onPointerMove={touch}><VirtualList items={list} keyOf={(d) => d.key} estimate={110} label={t.title} render={(d) => <Row d={d} actions={c.actions} onForm={(kind) => setForm({ d, kind })} />} /></div>}
      <p className="form-hint dev-since"><Since /></p>
      {form?.kind === 'name' && <NameForm device={form.d} onClose={() => setForm(null)} />}{form?.kind === 'attach' && <AttachForm device={form.d} onClose={() => setForm(null)} onNew={() => setForm({ d: form.d, kind: 'name' })} />}
    </>
  );
}
function Row({ d, actions, onForm }: { d: Device; actions: string; onForm: (k: 'name' | 'attach') => void }) {
  const t = useM(m); const sites = sitesOf(deviceStats(), d.ips).slice(0, 3); const v6 = !d.router && !d.named && d.ips[0]!.includes(':'); const to = { ip: d.key };
  const sub = d.router ? t.routerHint : isTunAddress(d.ips[0]!) && !d.named ? t.tunHint : d.named ? [d.ips[0]!, d.ips.length > 1 && t.moreAddr(d.ips.length - 1)].filter(Boolean).join(', ') : '';
  const state = d.active ? t.online : d.lastSeen ? t.seen(ago(d.lastSeen)) : t.never;
  return (
    <article className="dev-row">
      <a className="dev-main" href={href('devices', to)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); navigate('devices', to); scrollTo(0, 0); }}>
        <div className="dev-who"><div className="row"><Dot tone={d.active ? 'good' : 'idle'} /><b className="truncate" title={d.name}>{d.name}</b></div>{sub && <div className="muted truncate" title={d.router ? undefined : d.ips.join('\n')}>{sub}</div>}<div className="muted truncate">{d.active ? t.active(d.active) : state}</div></div>
        <div className="dev-num num"><span><i className="dev-d">↓</i>{speed(d.downSpeed)}</span><span><i className="dev-u">↑</i>{speed(d.upSpeed)}</span></div>
        <div className="dev-num num dev-total"><b>{bytes(d.up + d.down)}</b><span className="muted">{t.conns(d.count)}</span></div>
        {d.count > 0 && <ExitSummary d={d} />}
        {sites.length > 0 && <div className="dev-top muted"><span className="sr-only">{t.sites}: </span>{sites.map((s) => <span key={s.site} className="truncate">{s.site}</span>)}</div>}
      </a>
      {!d.router && <Menu label={actions} trigger={(p) => <IconButton icon={EllipsisVertical} label={`${actions}: ${d.name}`} {...p} />} items={[{ label: d.named ? t.rename : t.name, icon: Pencil, onSelect: () => onForm('name') }, v6 && { label: t.attach, icon: Link2, onSelect: () => onForm('attach') }]} />}
      {v6 && <button type="button" className="dev-attach" onClick={() => onForm('attach')}>{t.attach}</button>}
    </article>
  );
}
