import { BarChart3, ChevronRight, Download, MoreHorizontal, Trash2, X } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFilter, usePolling } from '@/app/hooks';
import { navigate, useParam } from '@/app/router';
import { navMsgs } from '@/app/nav';
import { defineMessages, plural, useM } from '@/i18n';
import { bytes, downloadFile, percent } from '@/lib/format';
import { useConnections } from '@/stores/connections';
import { clearHistory, type DayRow, dayKey, dayStart, type HistoryData, OTHER_SITE, queryHistory, ruleKey } from '@/stores/history';
import { useSession } from '@/stores/session';
import { useSettings, useUi } from '@/stores/settings';
import { Button, Card, Empty, IconButton, Menu, PageHeader, SearchField, Segmented, Select, Sheet, Skeleton } from '@/ui';
import { Meter } from '@/ui/charts';
import { confirm, toast } from '@/ui/toast';
import { VirtualList } from '@/ui/VirtualList';
import { type Bucket, buildTimeline, comparePeriods, deviceMatch, type Dim, mergeToday, rangeStart, type RangeDays, rankBy, type RankRow, toCsv, watched } from './data';
import { ROUTER } from '@/features/devices/model';
import type { FlowItem } from './flow';
import { FlowDiagram, type MidKind } from './FlowDiagram';
import { HistoryBars } from './HistoryBars';
import { useNames } from './names';
import './analytics.css';

const m = defineMessages({
  today: ['Сегодня', 'Today'], d7: ['7 дней', '7 days'], d30: ['30 дней', '30 days'], range: ['Период', 'Period'],
  about: ['История пишется, только пока панель открыта хотя бы в одной вкладке браузера, и хранится в этом браузере.', 'History is recorded only while the panel is open in at least one browser tab, and is kept in this browser.'],
  watched: [(a: string, b: string) => `За период записано ${a} из ${b}`, (a: string, b: string) => `Recorded ${a} of ${b} in this period`],
  hours: [(h: string) => `${h} ч`, (h: string) => `${h} h`], minutes: [(n: number) => n < 1 ? 'меньше минуты' : `${n} мин`, (n: number) => n < 1 ? 'less than a minute' : `${n} min`],
  off: ['Запись истории выключена. Новые данные не добавляются.', 'History recording is off. No new data is being added.'], turnOn: ['Включить запись', 'Turn on recording'],
  noStorage: ['Браузер не дал сохранить историю. Видны только данные с момента открытия вкладки.', 'The browser refused to store history. Only data since this tab was opened is shown.'],
  keep: [(n: number) => `В настройках хранение ограничено: ${n} ${plural(n, 'день', 'дня', 'дней')}. Более раннее удалено.`, (n: number) => `Settings keep only ${n} ${n === 1 ? 'day' : 'days'}. Older data was deleted.`],
  loadFail: ['Не удалось прочитать историю', 'Could not read the history'], retry: ['Повторить', 'Try again'],
  emptyTitle: ['За этот период записей нет', 'Nothing recorded in this period'], emptyText: ['Оставьте панель открытой в любой вкладке. Первые данные появятся через несколько секунд после начала трафика.', 'Leave the panel open in any tab. The first data appears a few seconds after traffic starts.'],
  emptyDevice: ['У этого устройства за период нет записанного трафика.', 'No recorded traffic for this device in this period.'],
  total: ['Всего', 'Total'], down: ['Получено', 'Received'], up: ['Отдано', 'Sent'],
  more: [(p: number) => `На ${p}\u00a0% больше, чем в прошлый период`, (p: number) => `${p}% more than the previous period`], less: [(p: number) => `На ${p}\u00a0% меньше, чем в прошлый период`, (p: number) => `${p}% less than the previous period`], same: ['Столько же, сколько в прошлый период', 'Same as the previous period'],
  matched: [(h: number) => `по ${h} ${plural(h, 'часу', 'часам', 'часам')}, записанным в обоих периодах`, (h: number) => `over ${h} ${h === 1 ? 'hour' : 'hours'} recorded in both periods`],
  noCompare: ['Сравнить с прошлым периодом нельзя: мало часов, записанных в обоих', 'No comparison: too few hours were recorded in both periods'],
  byHour: ['По часам', 'By hour'], byDay: ['По дням', 'By day'], unit: ['Шаг графика', 'Chart step'], chart: ['Трафик по времени', 'Traffic over time'],
  gap: ['не записывалось', 'not recorded'], part: [(p: number) => `записано ${p}\u00a0% времени`, (p: number) => `${p}% of the time recorded`], legendGap: ['Не записывалось', 'Not recorded'],
  by: ['Разбивка', 'Breakdown'], device: ['Устройства', 'Devices'], site: ['Сайты', 'Sites'], node: ['Выходы', 'Exits'], rule: ['Правила', 'Rules'], search: ['Найти в списке', 'Find in the list'], sort: ['Порядок', 'Order'], sortTotal: ['По объёму', 'By volume'], sortDown: ['По полученному', 'By received'], sortUp: ['По отданному', 'By sent'],
  all: [(n: number) => `Показать все: ${n}`, (n: number) => `Show all: ${n}`], fewer: ['Свернуть', 'Show fewer'], nothing: ['Ничего не найдено', 'Nothing found'], reset: ['Сбросить поиск', 'Clear search'],
  share: ['Доля', 'Share'], colName: ['Название', 'Name'], group: ['Группы', 'Groups'],
  short: ['Соединения короче секунды могут не попасть в историю.', 'Connections shorter than a second may be missing from history.'],
  flow: ['Поток трафика', 'Traffic flow'], live: ['Сейчас', 'Now'], forRange: ['За период', 'Period'], source: ['Данные', 'Data'], middle: ['Середина схемы', 'Middle column'], groups: ['Группы', 'Groups'], rules: ['Правила', 'Rules'],
  liveNote: ['Объём открытых сейчас соединений с момента их открытия.', 'Volume of currently open connections since each was opened.'], noFlow: ['Открытых соединений с трафиком сейчас нет.', 'No open connections with traffic right now.'],
  menu: ['Другие действия', 'More actions'], csv: ['Скачать CSV с подробностями', 'Download detailed CSV'], csvHours: ['Скачать CSV по часам', 'Download hourly CSV'], clear: ['Очистить историю', 'Clear history'],
  clearTitle: ['Удалить историю этого ядра?', 'Delete the history of this core?'], clearText: ['Записи о текущем ядре в этом браузере исчезнут без возможности восстановления. Записи о других ядрах останутся. Работа сети не изменится.', 'Records about the current core in this browser will be gone for good. Records about other cores stay. The network is not affected.'], delete: ['Удалить', 'Delete'], cleared: ['История удалена', 'History deleted'], clearFail: ['Не удалось удалить историю', 'Could not delete the history'],
  hDay: ['День', 'Day'], hHour: ['Час', 'Hour'], hDevice: ['Устройство', 'Device'], hIp: ['Адрес', 'Address'], hSite: ['Сайт', 'Site'], hGroup: ['Группа', 'Group'], hRule: ['Правило', 'Rule'], hNode: ['Выход', 'Exit'], hDown: ['Получено, байт', 'Received, bytes'], hUp: ['Отдано, байт', 'Sent, bytes'], hCover: ['Записано, секунд', 'Recorded, seconds'],
  only: ['Только', 'Only'], unfilter: ['Показать все устройства', 'Show all devices'], onlyThis: ['Только его трафик', 'Only its traffic'], conns: ['Соединения', 'Connections'], close: ['Закрыть', 'Close'],
});
type SortKey = 'total' | 'down' | 'up'; type MainDim = 'device' | 'site' | 'node' | 'rule';
const DIMS: MainDim[] = ['device', 'site', 'node', 'rule'];
const locale = (l: string) => (l === 'ru' ? 'ru-RU' : 'en-GB');

export default function Analytics() {
  const t = useM(m); const nav = useM(navMsgs); const names = useNames(); const lang = useSettings((s) => s.lang); const recording = useSettings((s) => s.recordHistory); const keepDays = useSettings((s) => s.historyDays); const core = useSession((s) => s.activeId); const given = useSettings((s) => s.deviceNames);
  const [dp, setDp] = useParam('days'); const [dev, setDev] = useParam('device'); const days: RangeDays = dp === '7' ? 7 : dp === '30' ? 30 : 1;
  const [res, setRes] = useState<{ key: string; now: number; data: HistoryData } | null>(null); const [error, setError] = useState(false); const seq = useRef(0); const kept = useRef(res); kept.current = res; const key = `${core}|${days}`;
  const load = useCallback((full?: boolean) => {
    const id = ++seq.current; const now = Date.now(); const start = rangeStart(days, now); const old = kept.current;
    if (full !== true && old?.key === `${core}|${days}` && dayKey(old.now) === dayKey(now)) { queryHistory(dayStart(now)).then((d) => { if (id === seq.current) setRes({ ...old, now, data: mergeToday(old.data, d, now) }); }, () => {}); return; }
    queryHistory(rangeStart(days * 2, now), start).then((data) => { if (id === seq.current) { setRes({ key: `${core}|${days}`, now, data }); setError(false); } }, () => { if (id === seq.current) setError(true); });
  }, [days, core]);
  useEffect(() => load(), [load]); usePolling(() => load(), 60_000);
  const data = res?.key === key ? res : null;
  const match = useMemo(() => (dev ? deviceMatch(dev, given, names.device('')) : undefined), [dev, given, names]);
  const rows = useMemo(() => (data ? (match ? data.data.days.filter((r) => match(r.device)) : data.data.days) : []), [data, match]);

  const exportRows = () => { const sep = lang === 'ru' ? ';' : ','; downloadFile(`meridian-traffic-${dayKey(Date.now())}.csv`, toCsv([[t.hDay, t.hDevice, t.hIp, t.hSite, t.hGroup, t.hRule, t.hNode, t.hDown, t.hUp], ...[...rows].sort((a, b) => a.day.localeCompare(b.day)).map((r) => [r.day, names.device(r.device), r.device, r.site === OTHER_SITE ? t.site + ' *' : r.site, r.group, r.rule, r.node, r.down, r.up])], sep), 'text/csv;charset=utf-8'); };
  const exportHours = () => { if (!data) return; const sep = lang === 'ru' ? ';' : ','; const b = buildTimeline({ days, unit: 'hour', now: data.now, hours: data.data.hours, cover: data.data.cover, device: match }).filter((x) => x.state === 'data'); const secs = new Map(data.data.cover.map((c) => [c.hour, c.secs])); downloadFile(`meridian-hours-${dayKey(Date.now())}.csv`, toCsv([[t.hDay, t.hHour, t.hDown, t.hUp, t.hCover], ...b.map((x) => [dayKey(x.t), new Date(x.t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }), x.down, x.up, Math.min(3600, secs.get(x.t) ?? 0)])], sep), 'text/csv;charset=utf-8'); };
  const clear = async () => { if (!(await confirm({ title: t.clearTitle, body: t.clearText, confirmLabel: t.delete, danger: true }))) return; try { await clearHistory(); toast(t.cleared); load(true); } catch { toast(t.clearFail, 'bad'); } };
  const has = !!data && data.data.days.length > 0;
  return (
    <div className="ana">
      <PageHeader title={nav.analytics} actions={<>
        <Segmented label={t.range} value={String(days) as '1' | '7' | '30'} onChange={(v) => setDp(v === '1' ? '' : v)} options={[{ value: '1', label: t.today }, { value: '7', label: t.d7 }, { value: '30', label: t.d30 }]} />
        <Menu label={t.menu} trigger={(p) => <IconButton icon={MoreHorizontal} label={t.menu} {...p} />} items={[{ label: t.csv, icon: Download, onSelect: exportRows, disabled: !rows.length }, { label: t.csvHours, icon: Download, onSelect: exportHours, disabled: !has }, null, { label: t.clear, icon: Trash2, onSelect: () => void clear(), danger: true }]} />
      </>} />
      {dev && <div className="ana-filter"><span className="wrap-any">{t.only} <b>{names.device(dev === ROUTER ? '' : dev)}</b></span><IconButton icon={X} label={t.unfilter} onClick={() => setDev('')} /></div>}
      {!recording && <div className="ana-note"><span className="grow">{t.off}</span><Button onClick={() => useSettings.getState().set({ recordHistory: true })}>{t.turnOn}</Button></div>}
      {data && !data.data.available && <div className="ana-note">{t.noStorage}</div>}
      {keepDays < days && <div className="ana-note">{t.keep(keepDays)}</div>}
      {error && !data ? <Card><Empty icon={BarChart3} title={t.loadFail} action={<Button onClick={() => load(true)}>{t.retry}</Button>} /></Card>
        : !data ? <Card><div className="col"><Skeleton h={34} w={180} /><Skeleton h={220} /><Skeleton h={16} w="60%" /></div></Card>
          : <Summary data={data} days={days} match={match} rows={rows} />}
      {data && !has && <Card><Empty icon={BarChart3} title={t.emptyTitle}>{t.emptyText}</Empty></Card>}
      {has && !rows.length && <Card><Empty icon={BarChart3} title={t.emptyDevice} action={<Button onClick={() => setDev('')}>{t.unfilter}</Button>} /></Card>}
      {rows.length > 0 && <Breakdown rows={rows} dev={dev} onDevice={setDev} />}
      <FlowCard rows={rows} match={match} loading={!data && !error} />
    </div>
  );
}

function Summary({ data: { data, now }, days, match, rows }: { data: { data: HistoryData; now: number }; days: RangeDays; match?: (ip: string) => boolean; rows: DayRow[] }) {
  const t = useM(m); const lang = useSettings((s) => s.lang); const [unit7, setUnit7] = useUi<'hour' | 'day'>('analytics.unit', 'day', ['hour', 'day']); const unit = days === 1 ? 'hour' : days === 30 ? 'day' : unit7; const [active, setActive] = useState<number | null>(null);
  const buckets = useMemo(() => buildTimeline({ days, unit, now, hours: data.hours, cover: data.cover, device: match }), [data, days, unit, now, match]); useEffect(() => setActive(null), [buckets.length]);
  const cmp = useMemo(() => comparePeriods({ days, now, hours: data.hours, cover: data.cover, device: match }), [data, days, now, match]);
  const start = rangeStart(days, now); const seen = watched(data.cover, start, now); const sum = rows.reduce((a, r) => { a.up += r.up; a.down += r.down; return a; }, { up: 0, down: 0 });
  const span = (s: number) => (s < 3600 ? t.minutes(Math.round(s / 60)) : t.hours((s / 3600).toLocaleString(locale(lang), { maximumFractionDigits: s < 36000 ? 1 : 0 })));
  const time = (b: Bucket) => { const d = new Date(b.t); const day = d.toLocaleDateString(locale(lang), { weekday: 'short', day: 'numeric', month: 'long' }); return unit === 'day' ? day : `${days > 1 ? day + ', ' : ''}${d.toLocaleTimeString(locale(lang), { hour: '2-digit', minute: '2-digit' })}–${new Date(b.end).toLocaleTimeString(locale(lang), { hour: '2-digit', minute: '2-digit' })}`; };
  const state = (b: Bucket) => (b.state === 'gap' ? t.gap : b.cover < 0.97 ? t.part(Math.max(1, Math.round(b.cover * 100))) : '');
  const describe = (b: Bucket) => [time(b), b.state === 'data' ? `${t.down} ${bytes(b.down)}, ${t.up} ${bytes(b.up)}` : '', state(b)].filter(Boolean).join(', ');
  const tick = (b: Bucket, i: number, dense: boolean) => { const d = new Date(b.t); if (unit === 'day') return days === 7 ? d.toLocaleDateString(locale(lang), { weekday: 'short', ...(dense ? {} : { day: 'numeric' }) }) : i % (dense ? 7 : 3) === 0 ? d.toLocaleDateString(locale(lang), { day: 'numeric', month: 'numeric' }) : null; if (days === 1) return d.getHours() % (dense ? 6 : 3) === 0 ? String(d.getHours()).padStart(2, '0') : null; return d.getHours() === 0 ? d.toLocaleDateString(locale(lang), { weekday: 'short' }) : null; };
  const b = active == null ? null : buckets[active]; const pct = cmp ? Math.round((cmp.cur / cmp.prev - 1) * 100) : 0; const show = b ?? sum;
  return (
    <Card className="ana-summary">
      <div className="ana-head">
        <div className="ana-total"><span className="muted">{b ? time(b) : t.total}</span><strong className="num">{b?.state === 'gap' ? '–' : bytes(show.up + show.down)}</strong></div>
        <dl className="ana-legend"><div><dt><i style={{ background: 'var(--c1)' }} />{t.down}</dt><dd className="num">{b?.state === 'gap' ? '–' : bytes(show.down)}</dd></div><div><dt><i style={{ background: 'var(--c2)' }} />{t.up}</dt><dd className="num">{b?.state === 'gap' ? '–' : bytes(show.up)}</dd></div></dl>
        <div className="ana-compare">{b ? <span className="muted">{state(b)}</span> : cmp ? <><b>{pct > 0 ? t.more(pct) : pct < 0 ? t.less(-pct) : t.same}</b><span className="muted">{t.matched(cmp.matched)}</span></> : <span className="muted">{t.noCompare}</span>}</div>
        {days === 7 && <Segmented label={t.unit} value={unit7} onChange={setUnit7} options={[{ value: 'day', label: t.byDay }, { value: 'hour', label: t.byHour }]} />}
      </div>
      <HistoryBars buckets={buckets} active={active} onActive={setActive} tick={tick} label={t.chart} describe={describe} />
      <p className="ana-foot muted"><span className="num"><i className="ana-gapkey" />{t.legendGap}</span><span className="num">{t.watched(span(seen), span((now - start) / 1000))}.</span><span>{t.about}</span></p>
    </Card>
  );
}

const Row = memo(function Row({ name, sub, r, max, total, onOpen }: { name: string; sub?: string; r: RankRow; max: number; total: number; onOpen: (k: string) => void }) {
  const v = r.up + r.down; const p = (v / total) * 100;
  return <button type="button" className="ana-item" onClick={() => onOpen(r.key)}><span className="ana-name"><span className="truncate" title={name}>{name}</span>{sub && <small className="truncate faint">{sub}</small>}</span><span className="ana-meter"><Meter value={v} max={max} color="var(--muted)" /></span><span className="ana-down num">{bytes(r.down)}</span><span className="ana-up num">{bytes(r.up)}</span><b className="num">{bytes(v)}</b><span className="ana-share num muted">{percent(p / 100)}</span><ChevronRight size={16} className="faint" /></button>;
});

function Breakdown({ rows, dev, onDevice }: { rows: DayRow[]; dev: string; onDevice: (v: string) => void }) {
  const t = useM(m); const names = useNames(); const [dim, setDim] = useUi<MainDim>('analytics.dim', 'device', ['device', 'site', 'node', 'rule']); const [sort, setSort] = useUi<SortKey>('analytics.sort', 'total', ['total', 'down', 'up']); const [q, setQ] = useState(''); const [all, setAll] = useState(false); const [open, setOpen] = useState<{ dim: MainDim; key: string } | null>(null); const f = useFilter(q);
  const label = useCallback((d: Dim, k: string) => (d === 'device' ? k : d === 'site' ? names.site(k) : d === 'rule' ? names.rule(k) : d === 'node' ? names.exit(k) : names.exit(k)), [names]);
  const keyOf = useCallback((d: Dim) => (r: DayRow) => (d === 'device' ? names.device(r.device) : r[d]), [names]);
  const ranked = useMemo(() => { const l = rankBy(rows, keyOf(dim)); return sort === 'total' ? l : l.sort((a, b) => b[sort] - a[sort]); }, [rows, dim, sort, keyOf]);
  const total = useMemo(() => Math.max(1, ranked.reduce((a, r) => a + r.up + r.down, 0)), [ranked]); const max = Math.max(1, ...ranked.slice(0, 1).map((r) => r.up + r.down), ...(sort === 'total' ? [] : ranked.map((r) => r.up + r.down)));
  const found = useMemo(() => ranked.filter((r) => f.test(label(dim, r.key))), [ranked, f, dim, label]); const list = all || q ? found : found.slice(0, 10);
  const click = useCallback((k: string) => setOpen({ dim, key: k }), [dim]);
  const row = (r: RankRow) => <Row key={r.key} name={label(dim, r.key)} r={r} max={max} total={total} onOpen={click} />;
  return (
    <Card title={t.by} className="ana-break">
      <div className="ana-tools">
        <Segmented label={t.by} value={dim} onChange={(v) => { setDim(v); setAll(false); setQ(''); }} options={DIMS.map((d) => ({ value: d, label: t[d] }))} />
        {ranked.length > 10 && <SearchField value={q} onChange={setQ} placeholder={t.search} />}
        <Select label={t.sort} value={sort} onChange={setSort} options={[{ value: 'total', label: t.sortTotal }, { value: 'down', label: t.sortDown }, { value: 'up', label: t.sortUp }]} />
      </div>
      <div className="ana-item ana-colhead" aria-hidden><span>{t.colName}</span><span className="ana-meter" /><span className="ana-down">{t.down}</span><span className="ana-up">{t.up}</span><span>{t.total}</span><span className="ana-share">{t.share}</span><span /></div>
      {!list.length ? <Empty icon={BarChart3} title={t.nothing} action={<Button onClick={() => setQ('')}>{t.reset}</Button>} /> : list.length > 60 ? <VirtualList items={list} keyOf={(r) => r.key} estimate={48} label={t[dim]} render={row} /> : <div>{list.map(row)}</div>}
      {!q && found.length > 10 && <Button variant="ghost" block onClick={() => setAll(!all)}>{all ? t.fewer : t.all(found.length)}</Button>}
      <p className="ana-foot muted">{t.short}</p>
      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? label(open.dim, open.key) : ''} subtitle={open ? t[open.dim] : ''} footer={open && !(open.dim === 'site' && open.key === OTHER_SITE) && open.key && <div className="row">
        {open.dim === 'device' && !dev && <Button onClick={() => { onDevice(names.deviceValue(open.key)); setOpen(null); }}>{t.onlyThis}</Button>}
        <Button variant="primary" onClick={() => navigate('connections', open.dim === 'device' ? { device: names.deviceValue(open.key) } : open.dim === 'site' ? { host: open.key } : open.dim === 'node' ? { via: open.key } : { rule: open.key })}>{t.conns}</Button></div>}>
        {open && <Detail rows={rows} sel={open} keyOf={keyOf} label={label} />}
      </Sheet>
    </Card>
  );
}
function Detail({ rows, sel, keyOf, label }: { rows: DayRow[]; sel: { dim: MainDim; key: string }; keyOf: (d: Dim) => (r: DayRow) => string; label: (d: Dim, k: string) => string }) {
  const t = useM(m); const mine = useMemo(() => rows.filter((r) => keyOf(sel.dim)(r) === sel.key), [rows, sel, keyOf]); const sum = mine.reduce((a, r) => { a.up += r.up; a.down += r.down; return a; }, { up: 0, down: 0 }); const total = Math.max(1, sum.up + sum.down);
  return (
    <div className="ana-detail">
      <div className="ana-head"><div className="ana-total"><span className="muted">{t.total}</span><strong className="num">{bytes(sum.up + sum.down)}</strong></div><dl className="ana-legend"><div><dt><i style={{ background: 'var(--c1)' }} />{t.down}</dt><dd className="num">{bytes(sum.down)}</dd></div><div><dt><i style={{ background: 'var(--c2)' }} />{t.up}</dt><dd className="num">{bytes(sum.up)}</dd></div></dl></div>
      {(['device', 'site', 'group', 'node', 'rule'] as Dim[]).filter((d) => d !== sel.dim).map((d) => <section key={d}><h3>{t[d as 'device']}</h3><ul>{rankBy(mine, keyOf(d)).slice(0, 6).map((r) => <li key={r.key}><span className="wrap-any grow">{label(d, r.key)}</span><span className="num">{bytes(r.up + r.down)}</span><span className="num muted ana-share">{percent((r.up + r.down) / total)}</span></li>)}</ul></section>)}
    </div>
  );
}

function FlowCard({ rows, match, loading }: { rows: DayRow[]; match?: (ip: string) => boolean; loading: boolean }) {
  const t = useM(m); const names = useNames(); const [src, setSrc] = useUi<'live' | 'range'>('analytics.flow', 'range', ['live', 'range']); const [mid, setMid] = useUi<MidKind>('analytics.mid', 'group', ['group', 'rule']); const [live, setLive] = useState<FlowItem[]>([]);
  usePolling(() => { const l: FlowItem[] = []; for (const c of useConnections.getState().active) if (!match || match(c.device)) l.push({ path: [names.device(c.device), mid === 'group' ? c.chains.at(-1) ?? '' : ruleKey(c), c.chains[0] ?? ''], v: c.upload + c.download }); setLive(l); }, 2000, src === 'live');
  const range = useMemo<FlowItem[]>(() => rows.map((r) => ({ path: [names.device(r.device), mid === 'group' ? r.group : r.rule, r.node], v: r.up + r.down })), [rows, mid, names]);
  const items = src === 'live' ? live : range; const name = useCallback((l: 0 | 1 | 2, k: string) => (l === 0 ? k : l === 1 && mid === 'rule' ? names.rule(k) : names.exit(k)), [names, mid]);
  return (
    <Card title={t.flow} actions={<Segmented label={t.source} value={src} onChange={setSrc} options={[{ value: 'live', label: t.live }, { value: 'range', label: t.forRange }]} />}>
      <div className="ana-tools"><Segmented label={t.middle} value={mid} onChange={setMid} options={[{ value: 'group', label: t.groups }, { value: 'rule', label: t.rules }]} />{src === 'live' && <span className="muted">{t.liveNote}</span>}</div>
      {items.some((i) => i.v > 0) ? <FlowDiagram items={items} mid={mid} name={name} deviceValue={names.deviceValue} /> : loading && src === 'range' ? <Skeleton h={260} /> : <p className="muted ana-noflow">{src === 'live' ? t.noFlow : t.emptyTitle}</p>}
    </Card>
  );
}
