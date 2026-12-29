import { useId, useLayoutEffect, useRef, useState } from 'react';
import { bytes } from '@/lib/format';
import { axisStep } from '@/ui/charts';
import type { Bucket } from './data';

const TOP = 8; const AXIS = 34; const LEFT = 52;
/** Stacked bars over local time. Unwatched time is hatched, partly watched time is visible in the strip under the bars. */
export function HistoryBars({ buckets, active, onActive, tick, label, describe, height = 220 }: { buckets: Bucket[]; active: number | null; onActive: (i: number | null) => void; /** axis text or null */ tick: (b: Bucket, i: number, dense: boolean) => string | null; label: string; describe: (b: Bucket) => string; height?: number }) {
  const box = useRef<HTMLDivElement>(null); const [w, setW] = useState(0); const id = useId();
  useLayoutEffect(() => { const el = box.current!; const f = () => setW(el.clientWidth); f(); const ro = new ResizeObserver(f); ro.observe(el); return () => ro.disconnect(); }, []);
  const n = buckets.length; const max = Math.max(...buckets.map((b) => b.up + b.down), 1); const step = axisStep(max, 3); const scale = step * Math.ceil(max / step);
  const h = height - TOP - AXIS; const y = (v: number) => TOP + h - (v / scale) * h; const slot = Math.max(1, w - LEFT) / n; const gap = Math.min(4, slot * 0.22); const lines: number[] = []; for (let v = step; v <= scale + 1; v += step) lines.push(v);
  const usable = buckets.reduce((a, b, i) => (b.state === 'future' ? a : i), 0);
  const pick = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); onActive(Math.max(0, Math.min(usable, Math.floor(((e.clientX - r.left - LEFT) / (r.width - LEFT)) * n)))); };
  const key = (e: React.KeyboardEvent) => {
    const cur = active ?? usable; const next = e.key === 'ArrowLeft' ? cur - 1 : e.key === 'ArrowRight' ? cur + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? usable : null;
    if (e.key === 'Escape') { onActive(null); return; } if (next == null) return; e.preventDefault(); onActive(Math.max(0, Math.min(usable, next)));
  };
  const cur = active == null ? null : buckets[active];
  return (
    <div ref={box} className="ana-bars" style={{ height }} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={usable} aria-valuenow={active ?? usable} aria-valuetext={describe(cur ?? buckets[usable]!)}
      onPointerDown={pick} onPointerMove={pick} onPointerLeave={(e) => { if (e.pointerType === 'mouse') onActive(null); }} onKeyDown={key} onBlur={() => onActive(null)}>
      {w > 0 && <svg width={w} height={height} aria-hidden>
        <defs><pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" className="ana-hatch" /></pattern></defs>
        {buckets.map((b, i) => b.state === 'gap' && <rect key={b.t} x={LEFT + i * slot} y={TOP} width={slot + 0.3} height={h} fill={`url(#${id})`} />)}
        {active != null && <rect x={LEFT + active * slot} y={TOP} width={slot} height={h} className="ana-cursor" />}
        {lines.map((v) => <line key={v} x1={LEFT} x2={w} y1={Math.round(y(v)) + 0.5} y2={Math.round(y(v)) + 0.5} className="ana-grid" />)}
        {buckets.map((b, i) => { if (b.state !== 'data') return null; const x = LEFT + i * slot + gap / 2; const bw = Math.max(1, slot - gap); const yd = y(b.down); const yu = y(b.down + b.up); return <g key={b.t} opacity={active != null && active !== i ? 0.55 : 1}><rect x={x} y={yd} width={bw} height={TOP + h - yd} fill="var(--c1)" /><rect x={x} y={yu} width={bw} height={yd - yu} fill="var(--c2)" /></g>; })}
        <line x1={LEFT} x2={w} y1={TOP + h + 0.5} y2={TOP + h + 0.5} className="ana-base" />
        {buckets.map((b, i) => b.state !== 'future' && b.cover > 0 && <rect key={b.t} x={LEFT + i * slot} y={TOP + h + 4} width={Math.max(1, slot * b.cover)} height="3" className="ana-cover" />)}
        {lines.map((v) => <text key={v} x={LEFT - 8} y={y(v) + 4} textAnchor="end" className="ana-axis">{bytes(v)}</text>)}
        {buckets.map((b, i) => { const s = tick(b, i, slot < (n === 7 ? 48 : 30)); const x = LEFT + i * slot + (n > 60 ? 2 : slot / 2); const end = x + 18 > w; return s && <text key={b.t} x={end ? w : x} y={height - 6} textAnchor={end ? 'end' : n > 60 ? 'start' : 'middle'} className="ana-axis">{s}</text>; })}
      </svg>}
    </div>
  );
}
