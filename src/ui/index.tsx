import { ChevronDown, Search, X } from 'lucide-react';
import { type ButtonHTMLAttributes, type ComponentType, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { common, useM } from '@/i18n';
import { quality } from '@/lib/format';
import { useSettings } from '@/stores/settings';
import './ui.css';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export type Icon = ComponentType<{ size?: number | string; strokeWidth?: number | string; className?: string }>;

/* ---------- actions ---------- */
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: 'primary' | 'soft' | 'ghost' | 'danger'; icon?: Icon; busy?: boolean; block?: boolean }
export function Button({ variant = 'soft', icon: I, busy, block, children, className, disabled, ...p }: BtnProps) {
  return (
    <button type="button" className={cx('btn', `btn-${variant}`, block && 'btn-block', className)} disabled={disabled || busy} aria-busy={busy || undefined} {...p}>
      {busy ? <Spinner /> : I && <I size={16} />}{children != null && <span className="truncate">{children}</span>}
    </button>
  );
}
/** Icon-only button: `label` is required and doubles as tooltip. */
export function IconButton({ icon: I, label, active, busy, tone, className, ...p }: { icon: Icon; label: string; active?: boolean; busy?: boolean; tone?: 'danger' } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={cx('icon-btn', active && 'is-active', tone === 'danger' && 'is-danger', className)} aria-label={label} title={label} aria-pressed={active} {...p}>{busy ? <Spinner /> : <I size={18} />}</button>;
}
export const Spinner = ({ size = 16 }: { size?: number }) => <span className="spinner" style={{ width: size, height: size }} aria-hidden />;

/* ---------- inputs ---------- */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="switch" onClick={(e) => { e.stopPropagation(); onChange(!checked); }}><i /></button>;
}
export function Segmented<T extends string>({ value, onChange, options, label, block, disabled }: { disabled?: boolean; value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number }[]; label: string; block?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.value === value);
    const n = (i + d + options.length) % options.length;
    onChange(options[n]!.value);
    (ref.current?.children[n] as HTMLElement | undefined)?.focus();
  };
  return (
    <div ref={ref} role="radiogroup" aria-label={label} className={cx('seg', block && 'seg-block')} onKeyDown={onKey}>
      {options.map((o) => <button disabled={disabled && o.value !== value} key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} onClick={() => onChange(o.value)}>{o.label}{o.count != null && <span className="seg-count num">{o.count}</span>}</button>)}
    </div>
  );
}
export function SearchField({ value, onChange, placeholder, className, ...p }: { value: string; onChange: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) {
  const c = useM(common);
  return (
    <label className={cx('field search', className)}>
      <Search size={16} />
      <input type="text" inputMode="search" enterKeyHint="search" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-label={placeholder ?? c.search} data-search data-autofocus={p.autoFocus || undefined} value={value} placeholder={placeholder ?? c.search} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.preventDefault(); e.stopPropagation(); onChange(''); } /* preventDefault: a dialog around the field stays open */ }} {...p} />
      {value && <button type="button" className="field-x" aria-label={c.clearSearch} onClick={() => onChange('')}><X size={15} /></button>}
    </label>
  );
}
/** Labelled text input with hint and error. */
export function TextField({ label, hint, error, className, trailing, ...p }: { label: string; hint?: ReactNode; error?: string; trailing?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={cx('form-field', className)}>
      <label htmlFor={id}>{label}</label>
      <div className={cx('field', error && 'is-bad')}><input id={id} data-autofocus={p.autoFocus || undefined} aria-invalid={!!error} aria-describedby={error || hint ? id + 'h' : undefined} {...p} />{trailing}</div>
      {(error || hint) && <p id={id + 'h'} className={error ? 'form-error' : 'form-hint'}>{error || hint}</p>}
    </div>
  );
}
export function Select<T extends string>({ value, onChange, options, label, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string; className?: string }) {
  return (
    <span className={cx('field select', className)}>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      <ChevronDown size={15} />
    </span>
  );
}

/* ---------- surfaces ---------- */
export function Card({ title, actions, children, className, flush, ...p }: { title?: ReactNode; actions?: ReactNode; flush?: boolean } & Omit<HTMLAttributes<HTMLElement>, 'title'>) {
  return (
    <section className={cx('card', flush && 'card-flush', className)} {...p}>
      {(title || actions) && <header className="card-head"><h2 className="truncate">{title}</h2>{actions && <div className="row">{actions}</div>}</header>}
      {children}
    </section>
  );
}
/** Page title row. `actions` stays on the right; on phones they wrap under the title only if needed. */
export function PageHeader({ title, meta, actions }: { title: string; meta?: ReactNode; actions?: ReactNode }) {
  useEffect(() => { document.title = `${title} – Meridian`; }, [title]);
  return <header className="page-head"><div className="page-title"><h1>{title}</h1>{meta && <div className="page-meta num">{meta}</div>}</div>{actions && <div className="page-actions">{actions}</div>}</header>;
}
/** Sticky filter/search row under the header. */
export const Toolbar = ({ children }: { children: ReactNode }) => <div className="toolbar">{children}</div>;
export const Badge = ({ tone = 'neutral', children, title }: { tone?: 'neutral' | 'good' | 'fair' | 'poor' | 'down' | 'accent'; children: ReactNode; title?: string }) => <span className={`badge badge-${tone}`} title={title}>{children}</span>;
export const Dot = ({ tone }: { tone: 'good' | 'fair' | 'poor' | 'down' | 'idle' | 'accent' }) => <i className={`dot dot-${tone}`} aria-hidden />;
export function Empty({ icon: I, title, children, action }: { icon: Icon; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><I size={30} strokeWidth={1.4} /><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>;
}
export const Skeleton = ({ h = 16, w = '100%', r }: { h?: number | string; w?: number | string; r?: number }) => <span className="skeleton" style={{ height: h, width: w, borderRadius: r }} aria-hidden />;
/** Definition rows for detail sheets. Undefined/empty values are skipped. */
export function KeyValues({ items }: { items: [label: string, value: ReactNode][] }) {
  return <dl className="kv">{items.filter(([, v]) => v != null && v !== '' && v !== false).map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="wrap-any">{v}</dd></div>)}</dl>;
}
/** One settings line: label + hint on the left, control on the right. */
export const SettingRow = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => <div className="setting"><div className="grow"><div>{label}</div>{hint && <p className="form-hint">{hint}</p>}</div><div className="setting-ctl">{children}</div></div>;

/* ---------- latency ---------- */
/** ms: undefined = not tested, 0 = timeout. Re-renders when thresholds change. */
export function Latency({ ms, testing, onTest, label }: { ms: number | undefined; testing?: boolean; onTest?: () => void; label?: string }) {
  useSettings((s) => s.latencyGood + s.latencyFair * 1e5);
  const ru = useSettings((s) => s.lang) === 'ru';
  const q = quality(ms);
  const text = ms == null ? '···' : ms <= 0 ? (ru ? 'нет' : 'fail') : String(ms);
  const title = label ?? (ms == null ? (ru ? 'Не проверялось' : 'Not tested') : ms <= 0 ? (ru ? 'Не отвечает' : 'No response') : `${ms} ${ru ? 'мс' : 'ms'}`);
  const body = testing ? <Spinner size={13} /> : text;
  return onTest
    ? <button type="button" className={`lat lat-btn lat-${q} num`} title={title} aria-label={`${title}. ${ru ? 'Проверить задержку' : 'Test latency'}`} disabled={testing} onClick={(e) => { e.stopPropagation(); onTest(); }}>{body}</button>
    : <span className={`lat lat-${q} num`} title={title}>{body}</span>;
}

/* ---------- overlays ---------- */
let locks = 0;
function useOverlay(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const cb = useRef(onClose); cb.current = onClose;
  useEffect(() => {
    const d = ref.current;
    if (!open || !d) return;
    const back = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    // React focuses `autoFocus` before the dialog is shown, and showModal then picks the first button.
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    if (++locks === 1) document.documentElement.classList.add('is-locked');
    const cancel = (e: Event) => { e.preventDefault(); cb.current(); };
    d.addEventListener('cancel', cancel);
    return () => { d.removeEventListener('cancel', cancel); if (d.open) d.close(); if (--locks === 0) document.documentElement.classList.remove('is-locked'); back?.focus?.({ preventScroll: true }); };
  }, [open]);
  return ref;
}
/** Bottom sheet on phones (drag the handle down to close), right-hand panel from 700px. Use `size="dialog"` for a small centred dialog. */
export function Sheet({ open, onClose, title, subtitle, children, footer, size = 'panel' }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'panel' | 'dialog' | 'wide' }) {
  const c = useM(common);
  const ref = useOverlay(open, onClose);
  const id = useId();
  const drag = useRef<{ y: number; t: number } | null>(null);
  // Selecting text in a field and releasing the button outside also ends in a click on the dialog itself.
  const outside = useRef(false);
  if (!open) return null;
  const move = (e: React.PointerEvent) => { if (drag.current && ref.current) ref.current.style.translate = `0 ${Math.max(0, e.clientY - drag.current.y)}px`; };
  const end = (e: React.PointerEvent) => {
    if (!drag.current || !ref.current) return;
    const dy = e.clientY - drag.current.y; const v = dy / Math.max(1, e.timeStamp - drag.current.t);
    drag.current = null; ref.current.style.translate = '';
    if (dy > 110 || (dy > 30 && v > 0.5)) onClose();
  };
  return createPortal(
    <dialog ref={ref} className={`sheet sheet-${size}`} aria-labelledby={id} onPointerDown={(e) => { outside.current = e.target === e.currentTarget; }} onClick={(e) => { if (e.target === e.currentTarget && outside.current) onClose(); }}>
      <div className="sheet-in">
        <div className="sheet-grab" onPointerDown={(e) => { drag.current = { y: e.clientY, t: e.timeStamp }; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={move} onPointerUp={end} onPointerCancel={end}><i /></div>
        <header className="sheet-head"><div className="grow"><h2 id={id} className="wrap-any">{title}</h2>{subtitle && <div className="muted wrap-any">{subtitle}</div>}</div><IconButton icon={X} label={c.close} onClick={onClose} /></header>
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </dialog>, document.body);
}

export interface MenuItem { label: string; icon?: Icon; onSelect: () => void; danger?: boolean; disabled?: boolean; checked?: boolean; hint?: string }
/** Dropdown menu. `trigger` receives props to spread on a button. Pass `null` items to draw separators. */
export function Menu({ items, trigger, label }: { items: (MenuItem | null | false)[]; label: string; trigger: (p: { onClick: (e: React.MouseEvent) => void; 'aria-haspopup': 'menu'; 'aria-expanded': boolean; ref: (el: HTMLButtonElement | null) => void }) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement | null>(null);
  const pop = useRef<HTMLDivElement>(null);
  const close = useCallback((focus = true) => { setOpen(false); if (focus) btn.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    if (!open || !pop.current || !btn.current) return;
    const el = pop.current; const b = btn.current.getBoundingClientRect();
    const w = el.offsetWidth; const h = el.offsetHeight; const m = 8;
    el.style.left = `${Math.max(m, Math.min(b.right - w, innerWidth - w - m))}px`;
    el.style.top = `${b.bottom + h + m > innerHeight && b.top - h - 4 > m ? b.top - h - 4 : Math.max(m, Math.min(b.bottom + 4, innerHeight - h - m))}px`;
    el.style.visibility = 'visible';
    el.querySelector<HTMLElement>('[role^=menuitem]:not(:disabled)')?.focus({ preventScroll: true });
    const out = (e: Event) => { if (!el.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close(false); };
    // Close only when the button really moved away: pages grow while loading, and phone bars resize the window.
    const away = () => { const n = btn.current?.getBoundingClientRect(); if (!n || Math.abs(n.top - b.top) > 24 || Math.abs(n.left - b.left) > 24) close(false); };
    document.addEventListener('pointerdown', out, true); addEventListener('resize', away); addEventListener('scroll', away, { passive: true });
    return () => { document.removeEventListener('pointerdown', out, true); removeEventListener('resize', away); removeEventListener('scroll', away); };
  }, [open, close]);
  const onKey = (e: React.KeyboardEvent) => {
    const list = [...(pop.current?.querySelectorAll<HTMLElement>('[role^=menuitem]:not(:disabled)') ?? [])];
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') close(); // the browser then moves on from the button, not from the end of the page
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); list.at(-1)?.focus(); }
  };
  return (
    <>
      {trigger({ onClick: (e) => { e.stopPropagation(); setOpen((o) => !o); }, 'aria-haspopup': 'menu', 'aria-expanded': open, ref: (el) => { btn.current = el; } })}
      {open && createPortal(
        <div ref={pop} role="menu" aria-label={label} className="menu" onKeyDown={onKey} onClick={(e) => e.stopPropagation()}>
          {items.filter((x) => x !== false).map((it, i) => it === null ? <hr key={i} /> : (
            <button key={i} type="button" role={it.checked == null ? 'menuitem' : 'menuitemcheckbox'} aria-checked={it.checked} disabled={it.disabled} title={it.hint} className={cx(it.danger && 'is-danger', it.checked && 'is-checked')} onClick={() => { close(); it.onSelect(); }}>
              {it.icon && <it.icon size={16} />}<span className="grow">{it.label}</span>
            </button>))}
        </div>, btn.current?.closest('dialog') ?? document.body)}
    </>
  );
}
