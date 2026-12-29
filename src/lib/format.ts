import { useSettings } from '@/stores/settings';

const UNITS = { ru: ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ', 'ПБ'], en: ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] } as const;
const lang = () => useSettings.getState().lang;
const NBSP = '\u00a0';

/** Ready formatters by language and digits, instead of passing options to toLocaleString for every number of a live list. */
const FORMATS = { ru: [0, 1, 2].map((maximumFractionDigits) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits })), en: [0, 1, 2].map((maximumFractionDigits) => new Intl.NumberFormat('en-US', { maximumFractionDigits })) };

/** 1536 -> "1,5 КБ" (1024-based). */
export function bytes(n: number | undefined | null): string {
  if (n == null || !Number.isFinite(n)) return '–';
  const u = UNITS[lang()];
  let v = Math.max(0, n);
  let i = 0;
  while (v >= 1000 && i < u.length - 1) { v /= 1024; i++; }
  const digits = i === 0 ? 0 : v < 10 ? 2 : v < 100 ? 1 : 0;
  return FORMATS[lang()][digits]!.format(v) + NBSP + u[i];
}
export const speed = (n: number | undefined | null) => (n == null ? '–' : bytes(n) + (lang() === 'ru' ? '/с' : '/s'));
/** 0.42 -> "42 %" (English: "42%"); a trace is "<1 %", not zero. */
export const percent = (x: number) => (x > 0 && x < 0.01 ? '<1' : String(Math.round(x * 100))) + (lang() === 'ru' ? NBSP : '') + '%';
export const int = (n: number) => n.toLocaleString(lang() === 'ru' ? 'ru-RU' : 'en-US');

/** ms -> "3 ч 12 мин" (two largest units) */
export function duration(ms: number): string {
  const ru = lang() === 'ru';
  const s = Math.max(0, Math.floor(ms / 1000));
  const parts: [number, string][] = [[Math.floor(s / 86400), ru ? 'д' : 'd'], [Math.floor(s / 3600) % 24, ru ? 'ч' : 'h'], [Math.floor(s / 60) % 60, ru ? 'мин' : 'min'], [s % 60, ru ? 'с' : 's']];
  const i = parts.findIndex(([v]) => v > 0);
  if (i < 0) return `0${NBSP}${ru ? 'с' : 's'}`;
  return parts.slice(i, i + 2).filter(([v]) => v > 0).map(([v, u]) => `${v}${NBSP}${u}`).join(' ');
}
/** "5 мин назад" */
export function ago(ts: number | string | Date | undefined | null): string {
  if (ts == null) return '–';
  const t = new Date(ts).getTime();
  if (!Number.isFinite(t) || t <= 0) return '–';
  const d = (t - Date.now()) / 1000;
  const rel = new Intl.RelativeTimeFormat(lang(), { numeric: 'auto', style: 'short' });
  const f = { format: (v: number, u: Intl.RelativeTimeFormatUnit) => rel.format(v, u).replace('.', '') }; // "3 мин. назад" -> "3 мин назад", as in duration()
  const a = Math.abs(d);
  if (a < 60) return f.format(Math.round(d), 'second');
  if (a < 3600) return f.format(Math.round(d / 60), 'minute');
  if (a < 86400) return f.format(Math.round(d / 3600), 'hour');
  return f.format(Math.round(d / 86400), 'day');
}
export const clock = (ts: number | Date) => new Date(ts).toLocaleTimeString(lang() === 'ru' ? 'ru-RU' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const dateTime = (ts: number | Date | string) => new Date(ts).toLocaleString(lang() === 'ru' ? 'ru-RU' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export type Quality = 'good' | 'fair' | 'poor' | 'down' | 'idle';
/** Latency class from user thresholds; undefined = never tested, 0 = timeout. */
export function quality(ms: number | undefined | null): Quality {
  if (ms == null) return 'idle';
  if (ms <= 0) return 'down';
  const { latencyGood, latencyFair } = useSettings.getState();
  return ms <= latencyGood ? 'good' : ms <= latencyFair ? 'fair' : 'poor';
}

/** Rows -> CSV with quoting and spreadsheet-formula neutralisation. */
export function toCsv(header: string[], rows: (string | number | undefined | null)[][]): string {
  const cell = (v: string | number | undefined | null) => {
    if (typeof v === 'number') return String(v);
    let s = v ?? '';
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r;]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return '\ufeff' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}
export function downloadFile(name: string, content: string, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
/** Works on plain http too, where navigator.clipboard is undefined. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const ta = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
  ta.style.cssText = 'position:fixed;top:0;opacity:0';
  // Everything outside the topmost dialog is inert.
  const back = document.activeElement as HTMLElement | null;
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* unsupported */ }
  ta.remove(); back?.focus?.({ preventScroll: true });
  return ok;
}
