import { ArrowDown, ArrowUp } from 'lucide-react';
import { memo, type ReactNode, useRef } from 'react';
import { bytes, clock, speed } from '@/lib/format';
import { cleanIp } from '@/lib/domain';
import type { Conn } from '@/stores/connections';
import { Button, cx, IconButton, Sheet } from '@/ui';
import { useM } from '@/i18n';
import { type Sort, type SortKey } from './model';
import { m } from './messages';

export type Col = SortKey;
type Texts = ReturnType<typeof useM<typeof m>>;
/** Default relative width, sort direction on first click, number alignment. */
export const COLS: Record<Col, { w: number; num?: boolean; label: (t: Texts) => string }> = {
  target: { w: 256, label: (t) => t.c_target }, device: { w: 144, label: (t) => t.device }, rule: { w: 128, label: (t) => t.rule }, exit: { w: 322, label: (t) => t.c_exit }, net: { w: 66, label: (t) => t.c_net },
  downSpeed: { w: 114, num: true, label: (t) => t.c_down }, upSpeed: { w: 114, num: true, label: (t) => t.c_up }, download: { w: 104, num: true, label: (t) => t.c_download }, upload: { w: 96, num: true, label: (t) => t.c_upload },
  age: { w: 104, num: true, label: (t) => t.c_age }, closedAt: { w: 116, num: true, label: (t) => t.c_closed }, ip: { w: 150, label: (t) => t.c_ip }, port: { w: 64, num: true, label: (t) => t.c_port }, process: { w: 110, label: (t) => t.c_process }, inbound: { w: 80, label: (t) => t.c_inbound },
};
export const DEFAULT_COLS: Col[] = ['target', 'device', 'exit', 'rule', 'net', 'downSpeed', 'upSpeed', 'download', 'upload', 'age'];
export const TABLET_COLS: Col[] = ['target', 'device', 'exit', 'downSpeed', 'download', 'age'];
/** A narrower screen shares the width differently. */
export const TABLET_W: Record<string, number> = { target: 250, device: 158, exit: 214, downSpeed: 142, download: 134, age: 120 };
/** Below 900 px one column fewer, so that most site names fit. */
export const SMALL_COLS: Col[] = ['target', 'device', 'exit', 'downSpeed', 'age'];
export const SMALL_W: Record<string, number> = { target: 330, device: 150, exit: 240, downSpeed: 158, age: 114 };
export const cleanCols = (v: unknown, fallback: Col[]): Col[] => { const a = Array.isArray(v) ? [...new Set(v.filter((x): x is Col => typeof x === 'string' && x in COLS && x !== 'closedAt'))] : []; return a.length ? a : fallback; };
/** Closed rows have no speed: one column with the closing time takes that place. */
export const colsFor = (cols: Col[], closed: boolean): Col[] => { if (!closed) return cols; const out = cols.filter((c) => c !== 'downSpeed' && c !== 'upSpeed'); return [...out, 'closedAt']; };
export const template = (cols: Col[], widths: Record<string, number>) => `${cols.map((c) => `minmax(0,${widths[c] ?? COLS[c].w}fr)`).join(' ')} var(--con-x)`;

export function Exit({ c, t }: { c: Conn; t: Texts }) {
  const node = c.chains[0] ?? '–'; const outer = c.chains.length > 1 ? c.chains.at(-1) : '';
  const label = c.exit === 'DIRECT' ? t.direct : c.exit === 'REJECT' ? t.rejected : node;
  return <span className="con-exit" title={[...c.chains].reverse().join(' → ')}>{outer && <><span className="con-exit-g">{outer}</span><span className="faint">→</span></>}<span className={cx('con-exit-n', c.exit === 'REJECT' && 'is-rejected')}>{label}</span></span>;
}
function cell(col: Col, c: Conn, t: Texts, name: string, age: string, quiet: string): ReactNode {
  const md = c.metadata;
  switch (col) {
    case 'target': return <><span className="truncate" title={c.target}>{c.target}</span>{md.destinationPort && <span className="faint">:{md.destinationPort}</span>}</>;
    case 'device': return <span className="truncate" title={name}>{name}</span>;
    case 'rule': return c.rule ? <span className="truncate" title={`${c.rule} ${c.rulePayload}`}>{c.rulePayload || c.rule}{c.rulePayload && <span className="muted"> {c.rule}</span>}</span> : <span className="faint">{t.noRule}</span>;
    case 'exit': return <Exit c={c} t={t} />;
    case 'net': return md.network.toUpperCase();
    case 'downSpeed': return c.closedAt ? <span className="muted">{t.isClosed}</span> : quiet ? <span className="faint truncate" title={quiet}>{quiet}</span> : c.downSpeed ? speed(c.downSpeed) : <span className="faint">0</span>;
    case 'upSpeed': return c.closedAt || quiet ? '' : c.upSpeed ? speed(c.upSpeed) : <span className="faint">0</span>;
    case 'download': return bytes(c.download);
    case 'upload': return bytes(c.upload);
    case 'age': return age;
    case 'closedAt': return c.closedAt ? clock(c.closedAt) : '';
    case 'ip': return <span className="truncate" title={cleanIp(md.destinationIP)}>{cleanIp(md.destinationIP) || '–'}</span>;
    case 'port': return md.destinationPort;
    case 'process': return <span className="truncate" title={md.processPath}>{md.process || '–'}</span>;
    case 'inbound': return md.type;
  }
}
/** `cols` and `t` must be stable references: rows re-render only when their connection or texts change. */
export const TableRow = memo(function TableRow({ c, cols, tpl, t, name, age, quiet, long, dim, onOpen, onClose }: { c: Conn; cols: Col[]; tpl: string; t: Texts; name: string; age: string; quiet: string; long: boolean; dim: boolean; onOpen: (c: Conn) => void; onClose?: (c: Conn) => void }) {
  return (
    <div className={cx('con-tr', dim && 'is-gone')} role="presentation" style={{ gridTemplateColumns: tpl }} onClick={() => onOpen(c)}>
      {cols.map((k) => <div key={k} role="gridcell" className={cx('con-td', COLS[k].num && 'con-num num', k === 'age' && long && 'is-long')} title={k === 'age' && long ? t.long : undefined}>{cell(k, c, t, name, age, quiet)}</div>)}
      <div role="gridcell" className="con-td con-x">{onClose && !c.closedAt && <CloseX label={`${t.closeOne}: ${c.target}`} onClick={() => onClose(c)} />}</div>
    </div>
  );
});
const CloseX = ({ label, onClick }: { label: string; onClick: () => void }) => <button type="button" tabIndex={-1} aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); onClick(); }}><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M3 3l8 8M11 3l-8 8" /></svg></button>;

export const PhoneRow = memo(function PhoneRow({ c, t, name, age, quiet, long, dim, closed, onOpen }: { c: Conn; t: Texts; name: string; age: string; quiet: string; long: boolean; dim: boolean; closed: boolean; onOpen: (c: Conn) => void }) {
  return (
    <button type="button" className={cx('con-pr', dim && 'is-gone')} onClick={() => onOpen(c)}>
      <span className="con-pr-a"><b className="truncate">{c.target}</b><span className="num con-pr-v">{closed ? clock(c.closedAt!) : c.closedAt ? t.isClosed : quiet ? <span className="faint">{quiet}</span> : c.downSpeed >= c.upSpeed ? <>{c.downSpeed ? <i className="con-d">↓</i> : null}{speed(c.downSpeed)}</> : <><i className="con-u">↑</i>{speed(c.upSpeed)}</>}</span></span>
      <span className="con-pr-b"><span className="truncate">{name}{c.metadata.network === 'udp' && ' · UDP'}</span><span className={cx('num', long && 'is-long')}>{age}</span></span>
      <span className="con-pr-b"><Exit c={c} t={t} /><span className="num">{bytes(c.download + c.upload)}</span></span>
    </button>
  );
});

export function Head({ cols, tpl, sort, onSort, widths, onWidths, t }: { cols: Col[]; tpl: string; sort: Sort; onSort: (k: Col) => void; widths: Record<string, number>; onWidths: (w: Record<string, number>, done: boolean) => void; t: Texts }) {
  const row = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; a: Col; b: Col; wa: number; wb: number; k: number; last: Record<string, number> } | null>(null);
  const w = (c: Col) => widths[c] ?? COLS[c].w;
  const shift = (a: Col, b: Col, wa: number, wb: number, d: number) => { const min = 44; const x = Math.max(min - wa, Math.min(wb - min, d)); return { ...widths, [a]: Math.round(wa + x), [b]: Math.round(wb - x) }; };
  return (
    <div ref={row} className="con-head" role="row" aria-rowindex={1} style={{ gridTemplateColumns: tpl }}>
      {cols.map((k, i) => { const on = sort.key === k; const next = cols[i + 1]; const l = COLS[k].label(t); return (
        <div key={k} role="columnheader" aria-sort={on ? (sort.desc ? 'descending' : 'ascending') : 'none'} className={cx('con-th', COLS[k].num && 'con-num', on && 'is-on')}>
          <button type="button" onClick={() => onSort(k)} title={l} aria-label={l}><span className="truncate">{k === 'downSpeed' ? <><i className="con-d">↓</i>{t.speedShort}</> : k === 'upSpeed' ? <><i className="con-u">↑</i>{t.speedShort}</> : l}</span>{on && (sort.desc ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}</button>
          {next && <i className="con-grip" role="separator" aria-orientation="vertical" aria-label={t.width(l)} tabIndex={0} aria-valuenow={w(k)}
            onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 12 : e.key === 'ArrowLeft' ? -12 : 0; if (d) { e.preventDefault(); e.stopPropagation(); onWidths(shift(k, next, w(k), w(next), d), true); } }}
            onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); const px = e.currentTarget.parentElement!.offsetWidth; drag.current = { x: e.clientX, a: k, b: next, wa: w(k), wb: w(next), k: w(k) / Math.max(1, px), last: widths }; }}
            onPointerMove={(e) => { const g = drag.current; if (g) { g.last = shift(g.a, g.b, g.wa, g.wb, (e.clientX - g.x) * g.k); onWidths(g.last, false); } }}
            onPointerUp={() => { const g = drag.current; drag.current = null; if (g) onWidths(g.last, true); }} onPointerCancel={() => { drag.current = null; }} />}
        </div>); })}
      <div role="columnheader"><span className="sr-only">{t.closeOne}</span></div>
    </div>
  );
}
export function ColumnsSheet({ open, onClose, cols, onChange, onReset }: { open: boolean; onClose: () => void; cols: Col[]; onChange: (c: Col[]) => void; onReset: () => void }) {
  const t = useM(m); const rest = (Object.keys(COLS) as Col[]).filter((c) => c !== 'closedAt' && !cols.includes(c));
  const swap = (i: number, j: number) => { const a = [...cols]; [a[i], a[j]] = [a[j]!, a[i]!]; onChange(a); };
  return (
    <Sheet open={open} onClose={onClose} title={t.columns} size="dialog" footer={<><Button onClick={onReset}>{t.defaults}</Button><Button variant="primary" onClick={onClose}>{t.done}</Button></>}>
      <p className="form-hint">{t.colsHint}</p>
      <ul className="con-cols">{[...cols, ...rest].map((c, i) => { const on = i < cols.length; return (
        <li key={c}><label className="grow row"><input type="checkbox" checked={on} disabled={on && cols.length === 1} onChange={() => onChange(on ? cols.filter((x) => x !== c) : [...cols, c])} /><span>{COLS[c].label(t)}</span></label>
          {on && <><IconButton icon={ArrowUp} label={`${COLS[c].label(t)}: ${t.left}`} disabled={i === 0} onClick={() => swap(i, i - 1)} /><IconButton icon={ArrowDown} label={`${COLS[c].label(t)}: ${t.right}`} disabled={i === cols.length - 1} onClick={() => swap(i, i + 1)} /></>}</li>); })}</ul>
    </Sheet>
  );
}
