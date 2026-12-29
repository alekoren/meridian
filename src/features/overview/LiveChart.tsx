import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { axisStep } from '@/ui/charts';
import { speed } from '@/lib/format';

const TOP = 18; const FOOT = 22; const BREAK = 3500;
interface Props { times: number[]; down: number[]; up: number[]; /** seconds */ span: number; pick: number | null; onPick: (t: number | null) => void; label: string; valueText: string; tick: (secs: number) => string; nowLabel: string }
/** Speed over a fixed stretch of real time. Missing seconds stay empty. */
export function LiveChart({ times, down, up, span, pick, onPick, label, valueText, tick, nowLabel }: Props) {
  const box = useRef<HTMLDivElement>(null); const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => { const el = box.current!; const f = () => setSize({ w: el.clientWidth, h: el.clientHeight }); f(); const ro = new ResizeObserver(f); ro.observe(el); return () => ro.disconnect(); }, []);
  const { w } = size; const h = Math.max(40, size.h - TOP - FOOT); const end = times.at(-1) ?? 0; const start = end - span * 1000;
  const v = useMemo(() => {
    let i0 = times.findIndex((t) => t >= start); if (i0 < 0) i0 = times.length; if (i0 > 0) i0--;
    let max = 1024; for (let i = i0; i < times.length; i++) max = Math.max(max, down[i]!, up[i]!);
    const step = axisStep(max, 2.6); const scale = step * Math.ceil((max * 1.02) / step); const x = (t: number) => ((t - start) / (span * 1000)) * w; const y = (n: number) => TOP + h - (n / scale) * h;
    const runs: [number, number][] = []; for (let i = i0; i < times.length; i++) { const r = runs.at(-1); if (r && times[i]! - times[i - 1]! <= BREAK) r[1] = i; else runs.push([i, i]); }
    const line = (a: number[]) => runs.map(([p, q]) => { let s = ''; for (let i = p; i <= q; i++) s += `${i === p ? 'M' : 'L'}${x(times[i]!).toFixed(1)} ${y(a[i]!).toFixed(1)}`; return s; }).join('');
    const area = (a: number[]) => runs.filter(([p, q]) => q > p).map(([p, q]) => { let s = `M${x(times[p]!).toFixed(1)} ${TOP + h}`; for (let i = p; i <= q; i++) s += `L${x(times[i]!).toFixed(1)} ${y(a[i]!).toFixed(1)}`; return `${s}L${x(times[q]!).toFixed(1)} ${TOP + h}Z`; }).join('');
    const lines: number[] = []; for (let n = step; n <= scale + 1; n += step) lines.push(n);
    return { x, y, lines, dl: line(down), ul: line(up), da: area(down), ua: area(up) };
  }, [times, down, up, start, span, w, h]);
  const nearest = (t: number) => { let b = times.length - 1; for (let i = b; i >= 0; i--) if (Math.abs(times[i]! - t) < Math.abs(times[b]! - t)) b = i; return b; };
  const at = pick == null ? -1 : nearest(pick);
  const point = (e: React.PointerEvent) => { if (!times.length) return; const r = e.currentTarget.getBoundingClientRect(); const i = nearest(start + ((e.clientX - r.left) / r.width) * span * 1000); onPick(times[i]!); };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { onPick(null); return; } const last = times.length - 1; if (last < 0) return; const cur = at < 0 ? last : at; const step = e.shiftKey ? 10 : 1; const first = Math.max(0, times.findIndex((t) => t >= start));
    const n = e.key === 'ArrowLeft' ? cur - step : e.key === 'ArrowRight' ? cur + step : e.key === 'Home' ? first : e.key === 'End' ? last : null; if (n == null) return; e.preventDefault(); onPick(n >= last ? null : times[Math.max(first, n)]!);
  };
  const marks = span <= 60 ? [45, 30, 15] : span <= 300 ? [240, 180, 120, 60] : [480, 360, 240, 120];
  return (
    <div ref={box} className="ovw-chart" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={span} aria-valuenow={at < 0 ? span : Math.max(0, Math.round((times[at]! - start) / 1000))} aria-valuetext={valueText} onPointerDown={point} onPointerMove={point} onPointerLeave={(e) => { if (e.pointerType === 'mouse') onPick(null); }} onPointerUp={(e) => { if (e.pointerType !== 'mouse') onPick(null); }} onPointerCancel={() => onPick(null)} onKeyDown={key} onBlur={() => onPick(null)}>
      {w > 0 && <svg width={w} height={size.h} aria-hidden>
        {v.lines.map((n) => <line key={n} x1="0" x2={w} y1={Math.round(v.y(n)) + 0.5} y2={Math.round(v.y(n)) + 0.5} className="ovw-grid" />)}
        <line x1="0" x2={w} y1={TOP + h + 0.5} y2={TOP + h + 0.5} className="ovw-base" />
        <path d={v.da} fill="var(--c1)" opacity=".13" /><path d={v.ua} fill="var(--c2)" opacity=".1" />
        <path d={v.ul} className="ovw-line" stroke="var(--c2)" /><path d={v.dl} className="ovw-line" stroke="var(--c1)" />
        {v.lines.map((n) => <text key={n} x="0" y={v.y(n) - 4} className="ovw-axis">{speed(n)}</text>)}
        {marks.map((s) => <text key={s} x={v.x(end - s * 1000)} y={size.h - 5} textAnchor="middle" className="ovw-axis">{tick(s)}</text>)}<text x={w} y={size.h - 5} textAnchor="end" className="ovw-axis">{nowLabel}</text>
        {at >= 0 && times[at]! >= start && <g><line x1={v.x(times[at]!)} x2={v.x(times[at]!)} y1={TOP} y2={TOP + h} className="ovw-cur" /><circle cx={v.x(times[at]!)} cy={v.y(down[at]!)} r="4" fill="var(--c1)" className="ovw-pt" /><circle cx={v.x(times[at]!)} cy={v.y(up[at]!)} r="4" fill="var(--c2)" className="ovw-pt" /></g>}
      </svg>}
    </div>
  );
}
