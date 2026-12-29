import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clock } from '@/lib/format';
import { useSettings } from '@/stores/settings';

/** Tiny inline trend. Values are drawn left to right, scaled to their own max. */
export function Sparkline({ values, color = 'var(--accent)', height = 28, fill = true, max }: { values: number[]; color?: string; height?: number; fill?: boolean; max?: number }) {
  if (values.length < 2) return <svg className="spark" height={height} aria-hidden />;
  const m = Math.max(max ?? 0, ...values, 1e-9);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(2)},${(height - 1.5 - (v / m) * (height - 3)).toFixed(2)}`);
  return (
    <svg className="spark" height={height} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden>
      {fill && <polygon points={`0,${height} ${pts.join(' ')} 100,${height}`} fill={color} opacity=".13" />}
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export interface ChartSeries { name: string; color: string; values: number[] }
/** Canvas time chart for live and historical data. `color` accepts any CSS colour incl. var(). Pointer/touch shows exact values. */
export function TimeChart({ times, series, format, height = 200, kind = 'area', formatTime = clock, label, stacked }: {
  times: number[]; series: ChartSeries[]; format: (v: number) => string; height?: number; kind?: 'area' | 'bar'; formatTime?: (t: number) => string; label: string; stacked?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const theme = useSettings((s) => `${s.theme}${s.accent}${s.oled}`);
  const [sys, setSys] = useState(0);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth)); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { const q = matchMedia('(prefers-color-scheme: dark)'); const f = () => setSys((n) => n + 1); q.addEventListener('change', f); return () => q.removeEventListener('change', f); }, []);

  const n = times.length;
  const idx = hover != null && hover < n ? hover : null;
  const gutter = 0;
  const xAt = (i: number, w: number) => kind === 'bar' ? gutter + ((i + 0.5) / Math.max(1, n)) * (w - gutter) : gutter + (n > 1 ? i / (n - 1) : 1) * (w - gutter);

  useLayoutEffect(() => {
    const cv = canvas.current; if (!cv || !width) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    cv.width = Math.round(width * dpr); cv.height = Math.round(height * dpr);
    const g = cv.getContext('2d'); if (!g) return;
    g.scale(dpr, dpr); g.clearRect(0, 0, width, height);
    const css = getComputedStyle(cv);
    const color = (c: string) => { const m = /^var\((--[\w-]+)\)$/.exec(c); return m ? css.getPropertyValue(m[1]!).trim() : c; };
    const top = 18; const bottom = 20; const h = height - top - bottom;
    let max = 0;
    for (let i = 0; i < n; i++) max = Math.max(max, stacked ? series.reduce((a, s) => a + (s.values[i] ?? 0), 0) : Math.max(0, ...series.map((s) => s.values[i] ?? 0)));
    const step = axisStep(max, 3); const scale = Math.max(step * Math.ceil(max / step), step);
    const y = (v: number) => top + h - (v / scale) * h;
    g.font = `500 11px ${css.fontFamily}`; g.textBaseline = 'bottom';
    const lines: number[] = []; for (let v = 0; v <= scale + step / 100; v += step) lines.push(v);
    g.strokeStyle = color('var(--line)'); g.lineWidth = 1;
    for (const v of lines) { const yy = Math.round(y(v)) + 0.5; g.beginPath(); g.moveTo(0, yy); g.lineTo(width, yy); g.stroke(); }
    const base = new Float64Array(n);
    for (const s of series) {
      const c = color(s.color); g.fillStyle = c; g.strokeStyle = c;
      if (kind === 'bar') {
        const slot = (width - gutter) / Math.max(1, n); const gap = Math.min(3, slot * 0.25);
        const bw = stacked ? Math.max(1, slot - gap) : Math.max(1, (slot - gap) / series.length); const k = series.indexOf(s);
        for (let i = 0; i < n; i++) { const v = s.values[i] ?? 0; if (!v) continue; const b = stacked ? base[i]! : 0; const x = gutter + i * slot + gap / 2 + (stacked ? 0 : k * bw); const y1 = y(b + v); g.fillRect(x, y1, Math.max(1, bw - (stacked ? 0 : 0.5)), Math.max(1, y(b) - y1)); if (stacked) base[i] = b + v; }
      } else if (n > 1) {
        g.beginPath(); for (let i = 0; i < n; i++) g.lineTo(xAt(i, width), y(s.values[i] ?? 0));
        g.lineWidth = 1.8; g.lineJoin = 'round'; g.stroke();
        g.lineTo(width, y(0)); g.lineTo(xAt(0, width), y(0)); g.globalAlpha = 0.1; g.fill(); g.globalAlpha = 1;
      }
    }
    g.fillStyle = color('var(--faint)');
    // A halo in the card colour keeps the labels readable over the series.
    g.save(); g.strokeStyle = color('var(--surface)'); g.lineWidth = 4; g.lineJoin = 'round'; for (const v of lines.slice(1)) { g.strokeText(format(v), 2, y(v) - 2); g.fillText(format(v), 2, y(v) - 2); } g.restore();
    g.textBaseline = 'alphabetic';
    if (n > 1) { g.textAlign = 'left'; g.fillText(formatTime(times[0]!), 2, height - 5); g.textAlign = 'right'; g.fillText(formatTime(times[n - 1]!), width - 2, height - 5); g.textAlign = 'left'; }
    if (idx != null) {
      const x = xAt(idx, width); g.strokeStyle = color('var(--line-2)'); g.lineWidth = 1; g.beginPath(); g.moveTo(x, top); g.lineTo(x, top + h); g.stroke();
      if (kind === 'area') for (const s of series) { g.fillStyle = color(s.color); g.beginPath(); g.arc(x, y(s.values[idx] ?? 0), 3.5, 0, 7); g.fill(); }
    }
  });
  void theme; void sys;

  const pick = (e: React.PointerEvent) => {
    if (!n) return; const r = e.currentTarget.getBoundingClientRect(); const p = (e.clientX - r.left - gutter) / Math.max(1, r.width - gutter);
    setHover(Math.max(0, Math.min(n - 1, kind === 'bar' ? Math.floor(p * n) : Math.round(p * (n - 1)))));
  };
  const last = idx ?? n - 1;
  return (
    <div>
      <div ref={box} className="chart" style={{ height, touchAction: 'pan-y' }} role="img" aria-label={`${label}. ${series.map((s) => `${s.name}: ${format(s.values[last] ?? 0)}`).join(', ')}`} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}>
        <canvas ref={canvas} />
        {idx != null && <Tip x={xAt(idx, width)} w={width}><b>{formatTime(times[idx]!)}</b>{series.map((s) => <span key={s.name} className="row"><i className="dot" style={{ background: s.color }} />{s.name}<b className="num">{format(s.values[idx] ?? 0)}</b></span>)}</Tip>}
      </div>
    </div>
  );
}
function Tip({ x, w, children }: { x: number; w: number; children: ReactNode }) {
  const right = x > w / 2;
  return <div className="chart-tip" style={right ? { right: w - x + 10 } : { left: x + 10 }}>{children}</div>;
}
/** Axis step for byte values. Rounded in the unit of the largest value, so labels read 0.5, 1, 1.5 GB. */
export function axisStep(max: number, lines: number): number {
  const top = max > 1 && max < Infinity ? max : 1; let unit = 1024 ** Math.floor(Math.log(top) / Math.log(1024));
  for (;;) {
    const v = top / lines / unit; const p = 10 ** Math.floor(Math.log10(v)); const m = v / p;
    const step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
    if (Math.ceil(top / (step * unit)) * step < 1000) return Math.max(1, step * unit);
    unit *= 1024; // 1000 KB would be labelled 0.98 MB
  }
}
/** Horizontal share bar for ranked lists. */
export const Meter = ({ value, max, color = 'var(--accent)' }: { value: number; max: number; color?: string }) => <span className="meter" aria-hidden><i style={{ width: `${max > 0 ? Math.max(value > 0 ? 1.5 : 0, Math.min(100, (value / max) * 100)) : 0}%`, background: color }} /></span>;
