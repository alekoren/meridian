import { ChevronRight } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMedia } from '@/app/hooks';
import { navigate } from '@/app/router';
import { defineMessages, plural, useM } from '@/i18n';
import { bytes, percent } from '@/lib/format';
import { Button, cx } from '@/ui';
import { buildFlow, isEmpty, type Flow, type FlowItem, type FlowNode, type Layer, layout, ribbon, selected, type Selection, toggle } from './flow';

const m = defineMessages({
  other: [(n: number) => `Остальное: ${n}`, (n: number) => `Other: ${n}`],
  devices: ['Устройства', 'Devices'], groups: ['Группы', 'Groups'], rules: ['Правила', 'Rules'], exits: ['Выходы', 'Exits'],
  hint: ['Нажмите на название, чтобы проследить путь. Второе нажатие в соседней колонке уточнит его.', 'Tap a name to follow its path. A second tap in another column narrows it.'],
  hintPhone: ['Нажмите на строку, чтобы проследить путь. Нажатие в другом списке уточнит его.', 'Tap a row to follow its path. A tap in another list narrows it.'],
  open: ['Показать соединения', 'Show connections'], clear: ['Сбросить', 'Clear'], label: ['Схема потока трафика', 'Traffic flow diagram'],
  names: [(n: number) => `${n} ${plural(n, 'имя', 'имени', 'имён')}`, (n: number) => `${n} names`],
});
const TOP_N = 6; const COLORS = ['--c3', '--c5', '--c4', '--c6', '--c7', '--c8'];
export type MidKind = 'group' | 'rule';
interface Props { items: FlowItem[]; mid: MidKind; name: (layer: Layer, key: string) => string; deviceValue: (name: string) => string }

export function FlowDiagram({ items, mid, name, deviceValue }: Props) {
  const t = useM(m); const box = useRef<HTMLDivElement>(null); const [w, setW] = useState(0); const [sel, setSel] = useState<Selection>({}); const [hover, setHover] = useState<Selection | null>(null);
  useLayoutEffect(() => { const el = box.current!; const f = () => setW(el.clientWidth); f(); const ro = new ResizeObserver(f); ro.observe(el); return () => ro.disconnect(); }, []);
  const flow = useMemo(() => buildFlow(items, TOP_N), [items]);
  // A chosen node may drop out of the top while data is live: keep only what still exists.
  const ids = useMemo(() => new Set(flow.layers.flat().map((n) => n.id)), [flow]);
  const cur = useMemo(() => Object.fromEntries(Object.entries(sel).filter(([, id]) => ids.has(id))) as Selection, [sel, ids]);
  useEffect(() => setSel({}), [mid]);
  const shown = hover && isEmpty(cur) ? hover : cur; const hot = useMemo(() => (isEmpty(shown) ? null : selected(flow, shown)), [flow, shown]);
  const label = (n: FlowNode) => (n.other ? t.other(n.folded) : name(n.layer, n.key));
  const color = useMemo(() => new Map(flow.layers[0].map((n, i) => [n.id, n.other ? 'var(--idle)' : `var(${COLORS[i % COLORS.length]})`])), [flow]);
  const act = (n: FlowNode) => setSel(toggle(flow, cur, n));
  const picked = ([0, 1, 2] as Layer[]).map((l) => flow.layers[l].find((n) => n.id === cur[l])).filter((n): n is FlowNode => !!n);
  const total = isEmpty(cur) ? flow.total : selected(flow, cur).total; const [d, g, x] = ([0, 1, 2] as Layer[]).map((l) => picked.find((n) => n.layer === l && !n.other));
  const params = { device: d?.key ? deviceValue(d.key) : undefined, via: x?.key || (mid === 'group' ? g?.key : undefined) || undefined, rule: (mid === 'rule' && g?.key) || undefined };
  const wide = w >= 620; const view = { flow, hot, label, color, act, cur, titles: [t.devices, mid === 'group' ? t.groups : t.rules, t.exits] };
  return (
    <div ref={box} className="ana-flow" role="group" aria-label={t.label} onKeyDown={(e) => { if (e.key === 'Escape' && !isEmpty(sel)) { e.stopPropagation(); setSel({}); } }}>
      <div className="ana-path" aria-live="polite">
        {picked.length ? <><span className="grow wrap-any">{picked.map((n, i) => <Fragment key={n.id}>{i > 0 && <ChevronRight size={14} />}<b>{label(n)}</b></Fragment>)}<span className="muted num" aria-live="off"> {bytes(total)}, {percent(total / flow.total)}</span></span>
          <span className="row">{(params.device || params.via || params.rule) && <Button onClick={() => navigate('connections', params)}>{t.open}</Button>}<Button variant="ghost" onClick={() => setSel({})}>{t.clear}</Button></span></>
          : <span className="muted">{wide ? t.hint : t.hintPhone}</span>}
      </div>
      {w > 0 && (wide ? <Wide {...view} w={w} onHover={setHover} /> : <Tall {...view} w={w} />)}
    </div>
  );
}
interface View { flow: Flow; hot: ReturnType<typeof selected> | null; label: (n: FlowNode) => string; color: Map<string, string>; act: (n: FlowNode) => void; cur: Selection; titles: string[]; w: number }

/** Columns left to right; names are real buttons placed over the drawing. */
function Wide({ flow, hot, label, color, act, cur, titles, w, onHover }: View & { onHover: (s: Selection | null) => void }) {
  const coarse = useMedia('(pointer: coarse)'); const slot = coarse ? 44 : 38; const BAR = 8;
  const most = Math.max(...flow.layers.map((l) => l.length)); const H = Math.max(260, most * (slot + 6) + 40);
  const { layers, links } = useMemo(() => layout(flow, H, 8, slot), [flow, H, slot]);
  const side = Math.min(220, w * 0.25); const mid = Math.min(190, w * 0.2); const x = [side, (w - mid) / 2, w - side - BAR]; const from = [x[0]! + BAR, x[1]! + mid + BAR]; const to = [x[1]!, x[2]!];
  return (
    <div className="ana-wide">
      <div className="ana-cols" style={{ gridTemplateColumns: `${side}px 1fr ${side}px` }}>{titles.map((s) => <span key={s}>{s}</span>)}</div>
      <div style={{ position: 'relative', height: H }}>
        <svg width={w} height={H} aria-hidden>
          {links.map((k) => <path key={k.id} d={ribbon(k, from[k.layer]!, to[k.layer]!, k.size, false)} fill={k.layer === 0 ? color.get(k.a.node.id) : 'var(--muted)'} className={cx('ana-link', hot && 'is-dim')} />)}
          {hot && links.map((k) => { const v = hot.links.get(k.id); return v && <path key={k.id} d={ribbon(k, from[k.layer]!, to[k.layer]!, (v / k.v) * k.size, false)} fill={k.layer === 0 ? color.get(k.a.node.id) : 'var(--accent)'} className="ana-link is-hot" />; })}
          {layers.map((l, i) => l.map((p) => <g key={p.node.id} opacity={hot && !hot.nodes.has(p.node.id) ? 0.3 : 1}><rect x={x[i]} y={p.at} width={i === 1 ? mid + BAR : BAR} height={Math.max(2, p.size)} rx="2" fill={i === 0 ? color.get(p.node.id) : i === 1 ? 'var(--sunken)' : 'var(--muted)'} />{i === 1 && <><rect x={x[1]} y={p.at} width="3" height={Math.max(2, p.size)} fill="var(--muted)" /><rect x={x[1]! + mid + BAR - 3} y={p.at} width="3" height={Math.max(2, p.size)} fill="var(--muted)" /></>}</g>))}
        </svg>
        {layers.map((l, i) => l.map((p) => (
          <button key={p.node.id} type="button" className={cx('ana-node', `is-${i}`, cur[p.node.layer] === p.node.id && 'is-on', hot && !hot.nodes.has(p.node.id) && 'is-dim')} aria-pressed={cur[p.node.layer] === p.node.id} title={label(p.node)} onClick={() => act(p.node)} onPointerEnter={(e) => { if (e.pointerType === 'mouse') onHover({ [p.node.layer]: p.node.id }); }} onPointerLeave={() => onHover(null)}
            style={{ top: p.slot + (p.slotSize - slot) / 2, height: slot, ...(i === 0 ? { left: 0, width: side - 8 } : i === 1 ? { left: x[1]! + 8, width: mid - 8 } : { left: w - side + 8, width: side - 8 }) }}>
            <span className="truncate">{label(p.node)}</span><small className="num">{hot && !hot.nodes.has(p.node.id) ? '' : bytes(hot ? hot.nodes.get(p.node.id) : p.node.value)}</small>
          </button>)))}
      </div>
    </div>
  );
}

/** Phone: three readable lists joined by ribbons. Bars and rows share one order, left to right = top to bottom. */
function Tall({ flow, hot, label, color, act, cur, titles, w }: View) {
  const { layers, links } = useMemo(() => layout(flow, w, 2, 3), [flow, w]); const H = 56;
  const fill = (n: FlowNode, i: number) => (n.layer === 0 ? color.get(n.id)! : n.other ? 'var(--idle)' : `color-mix(in oklab, var(--text) ${Math.max(18, 72 - i * 11)}%, var(--surface))`);
  const bar = (l: number, key: string) => <svg key={key} width={w} height="10" aria-hidden>{layers[l]!.map((p, i) => <rect key={p.node.id} x={p.at} width={Math.max(2, p.size)} height="10" fill={fill(p.node, i)} opacity={hot && !hot.nodes.has(p.node.id) ? 0.25 : 1} />)}</svg>;
  return (
    <div className="ana-tall">
      {flow.layers.map((nodes, l) => (
        <Fragment key={l}>
          {l > 0 && <svg width={w} height={H} aria-hidden>{links.filter((k) => k.layer === l - 1).map((k) => <Fragment key={k.id}><path d={ribbon(k, 0, H, k.size, true)} fill={l === 1 ? color.get(k.a.node.id) : 'var(--muted)'} className={cx('ana-link', hot && 'is-dim')} />{hot?.links.has(k.id) && <path d={ribbon(k, 0, H, (hot.links.get(k.id)! / k.v) * k.size, true)} fill={l === 1 ? color.get(k.a.node.id) : 'var(--accent)'} className="ana-link is-hot" />}</Fragment>)}</svg>}
          {l > 0 && bar(l, 'top')}
          <section><h3>{titles[l]}</h3>
            <ul>{nodes.map((n, i) => { const v = hot ? hot.nodes.get(n.id) ?? 0 : n.value; return <li key={n.id}><button type="button" className={cx('ana-row', cur[n.layer] === n.id && 'is-on', hot && !v && 'is-dim')} aria-pressed={cur[n.layer] === n.id} onClick={() => act(n)}><i style={{ background: fill(n, i) }} /><span className="truncate grow">{label(n)}</span><span className="num">{hot && !v ? '' : bytes(v)}</span></button></li>; })}</ul>
          </section>
          {l < 2 && bar(l, 'bottom')}
        </Fragment>))}
    </div>
  );
}
