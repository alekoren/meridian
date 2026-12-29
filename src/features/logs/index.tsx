import { ArrowDown, Copy, Download, Eraser, ListX, Pause, Play, ScrollText, Waypoints } from 'lucide-react';
import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDeviceName, useFilter, usePhone } from '@/app/hooks';
import { navMsgs } from '@/app/nav';
import { href, navigate, useParam } from '@/app/router';
import { causeMsgs } from '@/features/dns/words';
import { common, defineMessages, plural, useM } from '@/i18n';
import { cleanIp, isIp, isPrivateIp } from '@/lib/domain';
import { clock, downloadFile, int } from '@/lib/format';
import { causeOf, isReject, parseFlow, repeatKey } from '@/stores/logParse';
import { clearLogs, type Level, type LogLine, pauseLogs, RANK, startLogs, useLogs } from '@/stores/logs';
import { useUi } from '@/stores/settings';
import { Badge, Button, Empty, IconButton, KeyValues, PageHeader, SearchField, Segmented, Sheet, Skeleton } from '@/ui';
import { copy } from '@/ui/toast';
import { VirtualListIn } from '@/ui/VirtualList';
import './logs.css';

const m = defineMessages({
  search: ['Поиск, -исключить, /выражение/', 'Search, -exclude, /regex/'], level: ['Что показывать', 'What to show'], debug: ['Отладка', 'Debug'], info: ['Всё', 'All'], warning: ['Важное', 'Warnings'], error: ['Ошибки', 'Errors'],
  l_debug: ['отладка', 'debug'], l_info: ['инфо', 'info'], l_warning: ['внимание', 'warning'], l_error: ['ошибка', 'error'],
  lines: [(n: number, s: string) => `${s} ${plural(n, 'строка', 'строки', 'строк')}`, (n: number, s: string) => `${s} ${n === 1 ? 'line' : 'lines'}`], shown: [(a: string, b: string) => `${a} из ${b}`, (a: string, b: string) => `${a} of ${b}`],
  toEnd: ['К последним', 'To latest'], fresh: [(n: number, s: string) => `${s} ${plural(n, 'новая', 'новые', 'новых')}`, (_: number, s: string) => `${s} new`], paused: ['На паузе', 'Paused'], dropped: [(s: string) => `не поместилось: ${s}`, (s: string) => `did not fit: ${s}`],
  collapse: ['Свернуть повторы', 'Collapse repeats'], exportAs: ['Сохранить в файл', 'Save to file'], clear: ['Очистить', 'Clear'], bad: ['Ошибка в выражении', 'Invalid expression'],
  empty: ['Пока тихо', 'Nothing yet'], emptyBody: ['Строки появятся, как только ядро что-нибудь запишет.', 'Lines appear as soon as the core writes something.'], filtered: ['Нет строк с такими условиями. Новые подходящие строки появятся здесь.', 'No lines fit. New matching lines will appear here.'], lost: ['Нет связи с журналом. Переподключаемся, показаны прежние строки.', 'The log is disconnected. Reconnecting, earlier lines are shown.'],
  line: ['Строка журнала', 'Log line'], from: ['Устройство', 'Device'], to: ['Куда', 'Destination'], rule: ['Правило', 'Rule'], path: ['Путь', 'Path'], why: ['Почему сюда?', 'Why this route?'], conns: ['Соединения', 'Connections'], cause: ['Причина', 'Cause'], copyLine: ['Копировать строку', 'Copy line'], toConns: [(s: string) => `Соединения: ${s}`, (s: string) => `Connections: ${s}`],
});
interface Entry { line: LogLine; count: number }
const LEVELS: Level[] = ['debug', 'info', 'warning', 'error'];
const keys = new WeakMap<LogLine, string>();
const keyOf = (l: LogLine) => { let k = keys.get(l); if (k === undefined) keys.set(l, (k = l.level + repeatKey(l.text))); return k; };
const timeOf = (l: LogLine) => l.time || clock(l.at);
const asText = (l: LogLine) => `${timeOf(l)} ${l.level.toUpperCase()} ${l.text}`;
/** Addresses with an optional port. Group 1 is the address. */
const TOKEN = /(\[[0-9a-f:.]+\]|(?<![\w.-])\d{1,3}(?:\.\d{1,3}){3}(?![\w.])|(?<![\w.@/-])(?:[\w-]+\.)+[a-z][a-z0-9-]*[a-z0-9](?![\w-]))/gi;
const connHref = (h: string) => href('connections', isIp(h) && isPrivateIp(h) ? { device: cleanIp(h) } : { host: h });

const Text = memo(function Text({ text }: { text: string }) {
  const t = useM(m); const name = useDeviceName();
  return <>{text.split(TOKEN).map((x, i) => {
    if (i % 2 === 0) return x;
    const h = x.replace(/^\[|\]$/g, ''); const n = isIp(h) && isPrivateIp(h) ? name(h) : h;
    return <span key={i}><a href={connHref(h)} title={t.toConns(n)} onClick={(e) => e.stopPropagation()}>{x}</a>{n !== h && n !== cleanIp(h) && <span className="log-dev"> {n}</span>}</span>;
  })}</>;
});
const Row = memo(function Row({ line, count, onOpen }: { line: LogLine; count: number; onOpen: (l: LogLine) => void }) {
  const t = useM(m);
  return (
    <div className={`log-row is-${line.level}`} onClick={() => { if (!getSelection()?.toString()) onOpen(line); }}>
      <button type="button" className="log-time num" aria-haspopup="dialog" aria-label={`${t.line} ${timeOf(line)}`} onClick={(e) => { e.stopPropagation(); onOpen(line); }}>{timeOf(line)}</button>
      <span className="log-lvl">{t[`l_${line.level}`]}</span>
      <span className="log-text mono wrap-any"><Text text={line.text} />{count > 1 && <span className="log-x num"> ×{count}</span>}</span>
    </div>
  );
});
function LineSheet({ line, onClose }: { line: LogLine; onClose: () => void }) {
  const t = useM(m); const causes = useM(causeMsgs); const name = useDeviceName(); const f = parseFlow(line.text); const src = f && (/^127\.|^::1$/.test(f.src) ? '' : f.src);
  return (
    <Sheet open onClose={onClose} title={t.line} subtitle={<span className="num">{timeOf(line)}, {t[`l_${line.level}`]}</span>}
      footer={<><Button icon={Copy} onClick={() => void copy(asText(line))}>{t.copyLine}</Button>{f && <Button icon={Waypoints} onClick={() => navigate('diagnostics', { host: f.host, device: src || undefined })}>{t.why}</Button>}</>}>
      <p className="log-full mono wrap-any"><Text text={line.text} /></p>
      {f && <KeyValues items={[[t.cause, f.error ? causes[causeOf(f.error, f.host)] : isReject(f) && causes.reject], [t.from, src != null && name(src)], [t.to, `${f.host}${f.port && ` : ${f.port}`}, ${f.net}`], [t.rule, f.rule && [f.rule, f.payload].filter(Boolean).join(', ')], [t.path, [...new Set([f.group, f.node])].filter(Boolean).join(' → ')]]} />}
      {f && <div className="log-links"><Button onClick={() => navigate('connections', { host: f.host })}>{t.toConns(f.host)}</Button></div>}
    </Sheet>
  );
}

export default function LogsPage() {
  const t = useM(m); const c = useM(common); const { lines, level, paused, behind, dropped, stream } = useLogs();
  const [saved, setSaved] = useUi<Level>('logs.level', 'info', ['debug', 'info', 'warning', 'error']); const [pLevel, setPLevel] = useParam('level'); const [q, setQ] = useParam('q'); const [collapse, setCollapse] = useUi('logs.collapse', false); const [open, setOpen] = useState<LogLine | null>(null);
  const want = LEVELS.find((l) => l === pLevel) ?? saved;
  useEffect(() => startLogs(want), [want]);
  const f = useFilter(useDeferredValue(q));
  const rows = useMemo(() => {
    const out: Entry[] = []; const min = RANK[level];
    for (const line of lines) {
      if (RANK[line.level] < min || !f.test(line.text)) continue;
      const last = out.at(-1);
      if (collapse && last && keyOf(last.line) === keyOf(line)) out[out.length - 1] = { line: last.line, count: last.count + 1 }; else out.push({ line, count: 1 });
    }
    return out;
  }, [lines, level, f, collapse]);

  const phone = usePhone(); const box = useRef<HTMLDivElement>(null); const last = useRef(0); const byScroll = useRef(false);
  // The list corrects its own position while measuring rows, so only movement that follows real input counts as scrolling. 1.5 s covers a flick on a phone.
  const input = useRef(0); const held = useRef(false); const touch = () => { input.current = performance.now(); };
  useEffect(() => {
    const up = (e: Event) => { if (e.type === 'pointerup' && (e as PointerEvent).pointerType === 'touch') return; if (held.current) touch(); held.current = false; };
    const ends = ['pointerup', 'touchend', 'touchcancel']; ends.forEach((n) => addEventListener(n, up)); return () => ends.forEach((n) => removeEventListener(n, up));
  }, []);
  const pin = useCallback(() => { const el = box.current; if (!el || held.current || useLogs.getState().paused) return; el.scrollTop = el.scrollHeight; last.current = el.scrollTop; }, []);
  useLayoutEffect(pin, [rows, paused, pin]);
  // Rows are measured after they appear, which changes the total height.
  useEffect(() => { const el = box.current?.firstElementChild; if (!el) return; const o = new ResizeObserver(pin); o.observe(el); return () => o.disconnect(); }, [pin, rows.length === 0]);
  const onScroll = () => {
    const el = box.current!; const isPaused = useLogs.getState().paused; const top = last.current; if (isPaused) last.current = el.scrollTop;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (!held.current && performance.now() - input.current > 1500) return;
    if (!isPaused && el.scrollTop < top - 12 && gap > 24) { last.current = el.scrollTop; byScroll.current = true; pauseLogs(true); }
    else if (isPaused && byScroll.current && el.scrollTop > top && gap < 6) pauseLogs(false);
  };
  const setPaused = (v: boolean) => { byScroll.current = false; pauseLogs(v); };
  // The console takes what is left of the window under the controls.
  const wrap = useRef<HTMLDivElement>(null); const [top, setTop] = useState(0);
  useLayoutEffect(() => { const fit = () => setTop(Math.round((wrap.current?.getBoundingClientRect().top ?? 0) + scrollY)); fit(); const o = new ResizeObserver(fit); if (wrap.current?.parentElement) o.observe(wrap.current.parentElement); addEventListener('resize', fit); return () => { o.disconnect(); removeEventListener('resize', fit); }; }, []);
  useEffect(() => () => pauseLogs(false), []);

  const lost = stream !== 'open' && lines.length > 0; const loading = stream !== 'open' && !lines.length; const filtering = !!q || rows.length !== lines.length;
  // Spoken once per new filter: the visible counter changes with every line.
  const found = useMemo(() => (f.invalid ? t.bad : q ? t.shown(int(rows.length), int(lines.length)) : ''), [f, level]); // eslint-disable-line
  return (
    <>
      <PageHeader title={useM(navMsgs).logs} meta={<>{f.invalid ? t.bad : filtering && !collapse ? t.shown(int(rows.length), int(lines.length)) : t.lines(lines.length, int(lines.length))}<span className="sr-only" role="status">{found}</span></>}
        actions={<><IconButton icon={paused ? Play : Pause} label={paused ? c.resume : c.pause} active={paused} onClick={() => setPaused(!paused)} /><IconButton icon={Download} label={t.exportAs} disabled={!rows.length} onClick={() => downloadFile(`meridian-log-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`, rows.map((r) => asText(r.line) + (r.count > 1 ? ` ×${r.count}` : '')).join('\n'))} /><IconButton icon={Eraser} label={t.clear} disabled={!lines.length} onClick={clearLogs} /></>} />
      <div className="log-tools">
        <SearchField value={q} onChange={setQ} placeholder={t.search} aria-invalid={f.invalid} />
        <Segmented<Level> label={t.level} value={want} onChange={(v) => { setSaved(v); if (pLevel) setPLevel(''); }} options={[{ value: 'error', label: t.error }, { value: 'warning', label: t.warning }, { value: 'info', label: t.info }, { value: 'debug', label: t.debug }]} />
        <label className="log-check"><input type="checkbox" checked={collapse} onChange={(e) => setCollapse(e.target.checked)} />{t.collapse}</label>
      </div>
      {lost && <p className="log-lost" role="status">{t.lost}</p>}
      <div ref={wrap} className="log-wrap" style={{ '--log-top': `${top}px` } as React.CSSProperties}>
        <div ref={box} className="log-box" tabIndex={0} role="log" aria-live="off" aria-label={useM(navMsgs).logs} onScroll={onScroll} onWheel={touch} onTouchStart={() => { held.current = true; }} onTouchMove={touch} onKeyDown={touch} onPointerDown={(e) => { if (e.pointerType !== 'touch') held.current = true; }}>
          {rows.length ? <VirtualListIn items={rows} keyOf={(r) => r.line.id} estimate={phone ? 84 : 26} overscan={12} scroller={box} render={(r) => <Row line={r.line} count={r.count} onOpen={setOpen} />} />
            : loading ? <div className="log-skel" aria-busy>{[62, 80, 45, 70, 55, 84].map((w, i) => <Skeleton key={i} h={14} w={`${w}%`} />)}</div>
            : lines.length || q ? <Empty icon={ListX} title={c.nothingFound} action={q ? <Button onClick={() => setQ('')}>{c.clearSearch}</Button> : undefined}>{f.invalid ? t.bad : t.filtered}</Empty>
            : <Empty icon={ScrollText} title={t.empty}>{t.emptyBody}</Empty>}
        </div>
        {paused && <div className="log-jump"><Badge><span role="status">{t.paused}</span>{dropped > 0 && `, ${t.dropped(int(dropped))}`}</Badge><Button variant="primary" icon={ArrowDown} onClick={() => setPaused(false)}>{t.toEnd}{behind > 0 && <span className="num"> · {t.fresh(behind, int(behind))}</span>}</Button></div>}
      </div>
      {open && <LineSheet line={open} onClose={() => setOpen(null)} />}
    </>
  );
}
