import { ArrowLeftRight, ChevronDown, ChevronRight, EllipsisVertical, FileJson, FileSpreadsheet, ListFilter, Pause, Play, Columns3, SearchX, Trash2, X } from 'lucide-react';
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCanWrite, useDeviceName, useFilter, useMedia, usePhone } from '@/app/hooks';
import { navigate, useLocation, useParam } from '@/app/router';
import { addressesOf, deviceParam, ROUTER } from '@/features/devices/model';
import { common, useM } from '@/i18n';
import { api } from '@/api/client';
import { compareIp } from '@/lib/domain';
import { bytes, downloadFile, duration, int, speed } from '@/lib/format';
import { clearClosed, closeConnections, type Conn, openNow, setPaused, useConnections } from '@/stores/connections';
import { useProxies } from '@/stores/proxies';
import { useSettings, useUi } from '@/stores/settings';
import { Button, cx, Empty, IconButton, Menu, PageHeader, SearchField, Segmented, Select, Sheet, Skeleton, Toolbar } from '@/ui';
import { confirm, toast } from '@/ui/toast';
import { cleanCols, type Col, colsFor, ColumnsSheet, DEFAULT_COLS, Head, PhoneRow, SMALL_COLS, SMALL_W, TableRow, TABLET_COLS, TABLET_W, template } from './columns';
import { Detail } from './Detail';
import { List } from './List';
import { m } from './messages';
import { connsToCsv, type Filters, type Group, type GroupBy, groupConns, haystack, holdOrder, idleFor, IDLE_MS, LONG_MS, matcher, NOT_DIRECT, NUMERIC, rawConn, ruleText, type Sort, sortConns } from './model';
import './connections.css';

type Item = { g: Group; c?: undefined } | { g?: undefined; c: Conn };
const keyOf = (x: Item) => (x.g ? `g:${x.g.key}` : x.c.id);
const GROUPS: GroupBy[] = ['', 'device', 'site', 'node', 'rule'];
const NONE: readonly string[] = []; const NO_W: Record<string, number> = {};
/** Options that change only when the set changes, so an open native select does not flicker every second. */
function useStableSet(list: readonly string[]): readonly string[] { const key = list.join('\n'); return useMemo(() => list, [key]); } // eslint-disable-line

export default function Page() {
  const t = useM(m); const c0 = useM(common); const phone = usePhone(); const wide = useMedia('(min-width: 1400px)'); const small = useMedia('(max-width: 899px)'); const coarse = useMedia('(pointer: coarse)'); const canWrite = useCanWrite();
  const active = useConnections((s) => s.active); const closed = useConnections((s) => s.closed); const loaded = useConnections((s) => s.loaded); const paused = useConnections((s) => s.paused); const now = useConnections((s) => s.at); const stream = useConnections((s) => s.stream);
  const names = useSettings((s) => s.deviceNames); const closedLimit = useSettings((s) => s.closedLimit);
  const nameOf = useDeviceName();
  const { params } = useLocation(); const [tab, setTab] = useParam('tab'); const isClosed = tab === 'closed';
  const f: Filters = useMemo(() => ({ device: params.device ?? '', net: params.net ?? '', via: params.via ?? '', rule: params.rule ?? '', host: params.host ?? '', state: isClosed ? '' : params.state ?? '' }), [params.device, params.net, params.via, params.rule, params.host, params.state, isClosed]);
  const by: GroupBy = GROUPS.includes(params.group as GroupBy) ? (params.group as GroupBy) : '';
  const set = useCallback((p: Record<string, string | undefined>) => navigate('connections', { ...currentParams(), ...p }, true), []);
  // other screens read the same store: a pause must not outlive this one
  useEffect(() => () => { if (useConnections.getState().paused) setPaused(false); }, []);

  /* search: typed text is local, the URL follows (Safari limits history updates) */
  const [q, setQ] = useState(params.q ?? ''); const sent = useRef(q);
  useEffect(() => { if ((params.q ?? '') !== sent.current) { sent.current = params.q ?? ''; setQ(sent.current); } }, [params.q]);
  useEffect(() => { if (q === sent.current) return; const h = setTimeout(() => { sent.current = q; set({ q: q || undefined }); }, 300); return () => clearTimeout(h); }, [q, set]);
  const text = useFilter(q);

  const [sorts, setSorts] = useUi<{ open?: Sort; closed?: Sort }>('con.sort', {});
  const sort: Sort = (isClosed ? sorts.closed : sorts.open) ?? (isClosed ? { key: 'closedAt', desc: true } : { key: 'age', desc: false });
  const setSort = (s: Sort) => setSorts({ ...sorts, [isClosed ? 'closed' : 'open']: s });
  const onSort = (key: Col) => setSort(sort.key === key ? { key, desc: !sort.desc } : { key, desc: NUMERIC.has(key) && key !== 'age' });

  /* ---- list pipeline: filter, sort, hold, group ---- */
  const source = isClosed ? closed : active;
  const hay = useMemo(() => haystack(nameOf), [nameOf]);
  const clockForIdle = f.state ? now : 0;
  const sorted = useMemo(() => { const ok = matcher(f, names, clockForIdle); return sortConns(source.filter((c) => ok(c) && text.test(hay(c))), sort, nameOf); }, [source, f, names, clockForIdle, text, hay, sort.key, sort.desc, nameOf]); // eslint-disable-line
  const box = useRef<HTMLDivElement>(null); const touched = useRef(0); const down = useRef(false);
  const touch = useCallback(() => { touched.current = Date.now(); }, []);
  const [sync, setSync] = useState(0);
  const holdKey = [tab, q, sort.key, sort.desc, by, sync, ...Object.values(f)].join('\n');
  const last = useRef<{ key: string; rows: Conn[]; order: string[]; held: boolean }>({ key: '', rows: [], order: [], held: false });
  const view = useMemo(() => {
    const p = last.current; const el = box.current;
    const scrolled = !!el && el.getBoundingClientRect().top < -20;
    const held = p.key === holdKey && p.rows.length > 0 && (down.current || Date.now() - touched.current < 1500 || scrolled);
    const r = held ? holdOrder(p.rows, sorted, isClosed ? new Map(closed.map((c) => [c.id, c])) : new Map(active.map((c) => [c.id, c])), now) : { rows: sorted, fresh: 0 };
    if (!scrolled) r.fresh = 0; // at the top new rows come in by themselves in a moment
    last.current = { key: holdKey, rows: r.rows, order: p.key === holdKey ? p.order : [], held };
    return r;
  }, [sorted, holdKey]); // eslint-disable-line
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set()); useEffect(() => setOpenGroups(new Set()), [by]);
  const groups = useMemo(() => { if (!by) return null; const g = groupConns(view.rows, by, nameOf, sort, isClosed, last.current.held ? last.current.order : undefined); last.current.order = g.map((x) => x.key); return g; }, [view, by, nameOf, sort.key, sort.desc, isClosed]); // eslint-disable-line
  const items = useMemo<Item[]>(() => (groups ? groups.flatMap((g): Item[] => [{ g }, ...(openGroups.has(g.key) ? g.conns.map((c) => ({ c })) : [])]) : view.rows.map((c) => ({ c }))), [groups, view, openGroups]);
  const shown = useMemo(() => (isClosed ? view.rows : view.rows.filter((c) => !c.closedAt)), [view, isClosed]);
  const total = useMemo(() => { let d = 0; let u = 0; for (const c of active) { d += c.downSpeed; u += c.upSpeed; } return { d, u }; }, [active]);

  /* ---- actions ---- */
  const [busy, setBusy] = useState(false);
  const ask = (title: string, body: string, confirmLabel: string) => confirm({ title, body, confirmLabel, danger: true });
  const closeList = async (list: Conn[]) => {
    const ids = list.filter((c) => !c.closedAt).map((c) => c.id);
    if (!ids.length || !(await ask(t.closeShownQ(ids.length), t.closeShownBody, t.closeShown(ids.length)))) return;
    setBusy(true); const r = await closeConnections(ids); setBusy(false);
    if (r.failed) toast(t.closeFail(r.done, r.failed, r.error), 'bad'); else toast(t.closedN(r.done), 'good');
  };
  const closeAll = async () => {
    const n = openNow(); // on pause the list is older than what is about to close
    if (!(await ask(t.closeAllQ, t.closeAllBody(n, filtered), t.closeAll(n)))) return;
    setBusy(true); try { await api.closeAllConnections(); toast(t.closedAll, 'good'); } catch (e) { toast(t.failed(e instanceof Error ? e.message : String(e)), 'bad'); } setBusy(false);
  };
  const closeOne = useCallback(async (c: Conn) => { const r = await closeConnections([c.id]); if (r.failed) toast(t.failed(r.error), 'bad'); }, [t]);
  const save = (kind: 'csv' | 'json') => { const name = `meridian-connections-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`; if (kind === 'csv') downloadFile(`${name}.csv`, connsToCsv(shown, nameOf), 'text/csv;charset=utf-8'); else downloadFile(`${name}.json`, JSON.stringify(shown.map(rawConn), null, 2), 'application/json'); };

  /* ---- details ---- */
  const [detail, setDetail] = useState<Conn | null>(null);
  const seen = useRef<Conn | null>(null);
  const current = useMemo(() => {
    if (!detail) return (seen.current = null);
    const p = seen.current?.id === detail.id ? seen.current : detail;
    // In neither list: closed, and the closed list is switched off, cleared or full. Before the first snapshot both lists are empty and say nothing.
    return (seen.current = active.find((c) => c.id === p.id) ?? closed.find((c) => c.id === p.id) ?? (loaded && !p.closedAt ? { ...p, upSpeed: 0, downSpeed: 0, closedAt: now } : p));
  }, [detail, active, closed, loaded]); // eslint-disable-line
  const open = useCallback((c: Conn) => setDetail(c), []);

  /* ---- columns ---- */
  const [savedCols, setSavedCols] = useUi<Col[]>(wide ? 'con.cols' : 'con.cols.tablet', NONE as Col[]); const [savedW, setSavedW] = useUi<Record<string, number>>(wide ? 'con.widths' : 'con.widths.tablet', NO_W); const [dragW, setDragW] = useState<Record<string, number> | null>(null);
  const baseCols = useMemo(() => cleanCols(savedCols, wide ? DEFAULT_COLS : small ? SMALL_COLS : TABLET_COLS), [savedCols, wide, small]); const cols = useMemo(() => colsFor(baseCols, isClosed), [baseCols, isClosed]);
  const chosen = dragW ?? savedW; const widths = useMemo(() => (wide ? chosen : { ...TABLET_W, ...(baseCols === SMALL_COLS && SMALL_W), ...chosen }), [wide, chosen, baseCols]); const tpl = template(cols, widths);
  const [colsOpen, setColsOpen] = useState(false); const [filtersOpen, setFiltersOpen] = useState(false);

  /* ---- filter options ---- */
  const groupNames = useProxies((s) => s.groups);
  const devices = useStableSet(useMemo(() => { const a = [...new Set(source.map((c) => c.device))].sort(compareIp); const seen = new Set<string>(); return a.filter((ip) => { const n = nameOf(ip); if (seen.has(n)) return false; seen.add(n); return true; }); }, [source, nameOf]));
  const vias = useStableSet(useMemo(() => { const used = new Set(source.flatMap((c) => c.chains)); return [...groupNames.filter((g) => used.has(g)), ...[...used].filter((n) => !groupNames.includes(n)).sort((a, b) => a.localeCompare(b))]; }, [source, groupNames]));
  const rules = useStableSet(useMemo(() => [...new Set(source.map(ruleText))].filter(Boolean).sort((a, b) => a.localeCompare(b)), [source]));
  const with0 = (first: { value: string; label: string }[], list: readonly string[], cur: string, label: (v: string) => string) => [...first, ...(cur && !list.includes(cur) && !first.some((x) => x.value === cur) ? [cur, ...list] : list).map((value) => ({ value, label: label(value) }))];
  const devValue = f.device && (devices.find((ip) => addressesOf(f.device, names).has(ip)) ?? f.device);
  const viaLabel = (v: string) => (v === NOT_DIRECT ? t.notDirect : v === 'DIRECT' ? t.direct : v === 'REJECT' ? t.rejected : v);
  const devLabel = (v: string) => nameOf(v === ROUTER ? '' : v);
  const chips: [string, string][] = [];
  if (f.device) chips.push(['device', devLabel(f.device)]); if (f.net) chips.push(['net', f.net.toUpperCase()]); if (f.via) chips.push(['via', viaLabel(f.via)]); if (f.rule) chips.push(['rule', f.rule.replace(',', ' ')]); if (f.host) chips.push(['host', f.host]); if (f.state === 'idle') chips.push(['state', t.idleOnly]);
  const filtered = chips.length > 0 || !!q.trim();
  const reset = () => { setQ(''); sent.current = ''; set({ q: undefined, device: undefined, net: undefined, via: undefined, rule: undefined, host: undefined, state: undefined }); };

  const label = { device: t.device, via: t.via, rule: t.rule, net: t.net, state: t.state };
  const fields: Record<'device' | 'via' | 'rule' | 'net' | 'state' | 'group', ReactNode> = {
    device: <Select label={t.device} value={f.device ? deviceParam(devValue) : ''} onChange={(v) => set({ device: v || undefined })} options={with0([{ value: '', label: t.anyDevice }], devices.map(deviceParam), f.device ? deviceParam(devValue) : '', devLabel)} />,
    via: <Select label={t.via} value={f.via} onChange={(v) => set({ via: v || undefined })} options={with0([{ value: '', label: t.anyVia }, { value: NOT_DIRECT, label: t.notDirect }], vias, f.via, viaLabel)} />,
    rule: <Select label={t.rule} value={f.rule} onChange={(v) => set({ rule: v || undefined })} options={with0([{ value: '', label: t.anyRule }], rules, f.rule, (v) => v.replace(',', ' '))} />,
    net: <Segmented block={!wide} label={t.net} value={f.net} onChange={(v) => set({ net: v || undefined })} options={[{ value: '', label: t.anyNet }, { value: 'tcp', label: 'TCP' }, { value: 'udp', label: 'UDP' }]} />,
    state: isClosed ? null : <Select label={t.state} value={f.state} onChange={(v) => set({ state: v || undefined })} options={[{ value: '', label: t.anyState }, { value: 'idle', label: t.idleOnly }]} />,
    group: <Select label={t.group} value={by} onChange={(v) => set({ group: v || undefined })} options={[{ value: '', label: t.noGroup }, { value: 'device', label: t.byDevice }, { value: 'site', label: t.bySite }, { value: 'node', label: t.byNode }, { value: 'rule', label: t.byRule }]} />,
  };
  const sortKey = `${sort.key}${sort.desc ? '-' : ''}`;
  const presets = [...(isClosed ? [{ value: 'closedAt-', label: t.sortClosed }] : [{ value: 'age', label: t.sortNew }, { value: 'age-', label: t.sortOld }, { value: 'downSpeed-', label: t.sortDown }, { value: 'upSpeed-', label: t.sortUp }]), { value: 'download-', label: t.sortTraffic }, { value: 'target', label: t.sortTarget }];

  const label4 = (g: Group) => (by === 'device' ? g.label : by === 'node' ? viaLabel(g.key) || '–' : by === 'rule' ? g.key.replace(',', ' ') || t.noRule : g.label);
  // Connections without a rule or a path have no filter of their own: an empty one would show everything.
  const narrow = (g: Group) => { const first = g.conns[0]!; return by === 'device' ? { device: deviceParam(first.device) } : by === 'site' ? { host: g.key } : by === 'node' ? { via: g.key } : { rule: g.key }; };
  const toggle = useCallback((k: string) => { touch(); setOpenGroups((s) => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n; }); }, [touch]);
  const row = (x: Item): ReactNode => {
    if (x.g) { const g = x.g; return <GroupRow phone={phone} g={g} label={label4(g)} open={openGroups.has(g.key)} closed={isClosed} onToggle={toggle} menu={<Menu label={t.menuGroup} trigger={(p) => <IconButton icon={EllipsisVertical} label={`${t.menuGroup}: ${label4(g)}`} {...p} />} items={[(by === 'device' || g.key !== '') && { label: t.showOnly, icon: ListFilter, onSelect: () => set({ ...narrow(g), group: undefined }) }, canWrite && !isClosed && g.count > 0 && { label: t.closeShown(g.count), icon: X, danger: true, onSelect: () => void closeList(g.conns) }]} />} />; }
    const c = x.c; const idle = isClosed ? 0 : idleFor(c, now); const life = (c.closedAt ?? now) - c.startMs;
    const p = { c, t, name: nameOf(c.device), age: age(life), quiet: idle >= IDLE_MS ? t.quiet(duration(Math.floor(idle / 60_000) * 60_000)) : '', long: life >= LONG_MS, dim: !isClosed && !!c.closedAt, onOpen: open };
    return phone ? <PhoneRow {...p} closed={isClosed} /> : <TableRow {...p} cols={cols} tpl={tpl} onClose={canWrite ? closeOne : undefined} />;
  };

  const stop = () => { down.current = false; touch(); };
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = top.current?.firstElementChild; if (!el) return; const ro = new ResizeObserver(() => top.current?.parentElement?.style.setProperty('--con-bar', `${el.getBoundingClientRect().height}px`)); ro.observe(el); return () => ro.disconnect(); }, []);
  const behind = <Behind />;
  return (
    <div className="con-page">
      <PageHeader title={t.title} meta={<span className="con-speed"><span><i className="con-d">↓</i> {speed(total.d)}</span><span><i className="con-u">↑</i> {speed(total.u)}</span></span>} actions={<>
        <Button icon={paused ? Play : Pause} variant={paused ? 'primary' : 'soft'} onClick={() => setPaused(!paused)}>{paused ? c0.resume : c0.pause}</Button>
        <Menu label={c0.actions} trigger={(p) => <IconButton icon={EllipsisVertical} label={c0.actions} busy={busy} {...p} />} items={[
          { label: t.csv, icon: FileSpreadsheet, disabled: !shown.length, onSelect: () => save('csv') }, { label: t.json, icon: FileJson, disabled: !shown.length, onSelect: () => save('json') }, !phone && { label: t.columns, icon: Columns3, onSelect: () => setColsOpen(true) },
          closed.length > 0 && { label: t.clearClosed, icon: Trash2, onSelect: clearClosed }, canWrite && null, canWrite && { label: t.closeAll(active.length), icon: X, danger: true, disabled: !active.length || busy, onSelect: () => void closeAll() }]} /></>} />
      <div className="con-tabs"><Segmented block={phone} label={t.tabs} value={isClosed ? 'closed' : 'active'} onChange={(v) => setTab(v === 'closed' ? 'closed' : '')} options={[{ value: 'active', label: t.active, count: active.length }, { value: 'closed', label: t.closed, count: closed.length }]} />
        {filtered && loaded && <div className="con-shown"><span className="muted num">{t.shown(shown.length, source.length)}</span>{canWrite && !isClosed && shown.length > 0 && <Button variant="danger" busy={busy} onClick={() => void closeList(shown)}>{t.closeShown(shown.length)}</Button>}</div>}</div>
      <div ref={top} className="con-top"><Toolbar>
        <SearchField value={q} onChange={setQ} placeholder={t.search} aria-invalid={text.invalid || undefined} />
        {wide ? <>{fields.device}{fields.via}{fields.rule}{fields.net}{fields.state}{fields.group}</> : <Button icon={ListFilter} className={cx('con-fbtn', chips.length > 0 && 'is-on')} aria-label={c0.filters} onClick={() => setFiltersOpen(true)}>{phone ? chips.length || null : `${c0.filters}${chips.length ? `: ${chips.length}` : ''}`}</Button>}
        {text.invalid && <p className="form-error con-line">{t.badRegex}</p>}
        {chips.length > 0 && <div className="con-chips con-line">{chips.map(([k, v]) => <button key={k} type="button" className="con-chip" aria-label={t.removeFilter(v)} onClick={() => set({ [k]: undefined })}><span className="muted">{k === 'host' ? t.host : label[k as keyof typeof label]}</span><span className="truncate">{v}</span><X size={13} /></button>)}{chips.length > 1 && <Button variant="ghost" onClick={reset}>{c0.reset}</Button>}</div>}
        {paused ? behind : stream === 'retrying' && loaded && <p className="con-line con-note" role="status">{t.stale}</p>}
        {view.fresh > 0 && <button type="button" className="con-fresh num" onClick={() => { touched.current = 0; setSync((n) => n + 1); if (box.current && box.current.getBoundingClientRect().top < 0) scrollTo({ top: 0 }); }}>{t.fresh(view.fresh)}</button>}
      </Toolbar></div>
      {!loaded ? <div className="con-skel">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} h={phone ? 62 : 30} />)}</div>
        : !items.length ? (filtered && source.length > 0 ? <Empty icon={SearchX} title={t.noMatch} action={<Button onClick={reset}>{t.resetFilters}</Button>}>{t.noMatchText(source.length)}</Empty>
          : isClosed ? <Empty icon={ArrowLeftRight} title={t.emptyClosed}>{closedLimit ? t.emptyClosedText(closedLimit) : t.closedOff}</Empty> : <Empty icon={ArrowLeftRight} title={t.emptyTitle}>{t.emptyText}</Empty>)
          : <div className={cx('con-list', phone ? 'is-phone' : 'is-table')} onPointerDown={() => { down.current = true; touch(); }} onPointerUp={stop} onPointerCancel={stop} onPointerMove={touch} onPointerLeave={() => { down.current = false; }} onTouchMove={touch}>
            <List items={items} keyOf={keyOf} size={(x) => (x.g ? (phone ? 4 : 3) : phone ? 4.75 : coarse ? 2.75 : 2.375)} render={row} label={isClosed ? t.closed : t.active} table={!phone} hint={t.keys} columns={cols.length + 1} boxRef={box} onTouch={touch}
              head={!phone && <Head cols={cols} tpl={tpl} sort={sort} onSort={onSort} widths={widths} t={t} onWidths={(w, done) => { if (done) { setDragW(null); setSavedW(w); } else setDragW(w); }} />}
              onOpen={(x) => (x.g ? toggle(x.g.key) : open(x.c))} onDelete={(x) => { if (x.c && canWrite && !isClosed) void closeOne(x.c); }} />
          </div>}
      <Sheet open={filtersOpen} onClose={() => setFiltersOpen(false)} title={c0.filters} footer={<><Button onClick={reset} disabled={!filtered}>{c0.reset}</Button><Button variant="primary" onClick={() => setFiltersOpen(false)}>{t.done}</Button></>}>
        <div className="con-form">
          {(['device', 'via', 'rule', 'net', 'state'] as const).map((k) => fields[k] && <div key={k} className="form-field"><label>{label[k]}</label>{fields[k]}</div>)}
          <div className="form-field"><label>{t.group}</label>{fields.group}</div>
          <div className="form-field"><label>{t.sort}</label><Select label={t.sort} value={sortKey} onChange={(v) => setSort({ key: v.replace('-', '') as Col, desc: v.endsWith('-') })} options={presets.some((p) => p.value === sortKey) ? presets : [{ value: sortKey, label: t.sortTable }, ...presets]} /></div>
        </div>
      </Sheet>
      <ColumnsSheet open={colsOpen} onClose={() => setColsOpen(false)} cols={baseCols} onChange={setSavedCols} onReset={() => { setSavedCols([]); setSavedW({}); }} />
      <Detail conn={current} onDismiss={() => setDetail(null)} onCloseConn={(c) => void closeOne(c)} />
    </div>
  );
}
/** Whole minutes after the first one, so most rows do not re-render every second. */
const age = (ms: number) => duration(ms < 60_000 ? ms : Math.floor(ms / 60_000) * 60_000);
const currentParams = () => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] ?? ''));
function Behind() {
  const t = useM(m); const n = useConnections((s) => s.behind); const o = useConnections((s) => s.behindOpened);
  return <p className="con-line con-note num" role="status">{t.pausedNow} {n > 0 && <span aria-live="off">{t.changed(o, n - o)}</span>}</p>;
}
const GroupRow = memo(function GroupRow({ g, label, open, closed, onToggle, menu, phone }: { g: Group; label: string; open: boolean; closed: boolean; phone: boolean; onToggle: (k: string) => void; menu: ReactNode }) {
  return (
    <div className="con-g" role={phone ? undefined : 'gridcell'}>
      <button type="button" className="con-g-b" aria-expanded={open} onClick={() => onToggle(g.key)}>
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        <span className="con-g-n"><b className="truncate" title={label}>{label}</b><span className="muted num">{int(g.count)}{phone && ` · ${bytes(g.download + g.upload)}`}</span></span>
        <span className="con-g-t num">{!closed && <span><span><i className="con-d">↓</i>{speed(g.downSpeed)}</span><span><i className="con-u">↑</i>{speed(g.upSpeed)}</span></span>}{!phone && <span className="muted">{bytes(g.download + g.upload)}</span>}</span>
      </button>{menu}
    </div>
  );
});
