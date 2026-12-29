import { ChevronsUpDown, Ellipsis, Search, ServerCog, WifiOff } from 'lucide-react';
import { Component, type ComponentType, lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { setPauseWhenHidden } from '@/api/client';
import { common, defineMessages, getM, useM } from '@/i18n';
import { speed } from '@/lib/format';
import { activeBackend, connect, reconnect, useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';
import { useTraffic } from '@/stores/traffic';
import { Button, cx, Empty, Menu, Sheet, Skeleton } from '@/ui';
import { Sparkline } from '@/ui/charts';
import { dismissConfirm, dismissToast, toast, useConfirm, useToasts } from '@/ui/toast';
import { glide } from './hooks';
import { NAV, navMsgs } from './nav';
import { Palette, usePalette } from './Palette';
import { href, navigate, type Route, useLocation } from './router';
import './app.css';

setPauseWhenHidden(() => useSettings.getState().pauseHidden);
/** Set when the code of a screen did not load. React and browsers remember such a failure, and after a panel update the old files are gone: only a reload helps. */
let codeMissing = false;
const screen = (load: () => Promise<{ default: ComponentType }>) => lazy(() => load().catch((e: unknown) => { codeMissing = true; throw e; }));
const pages: Record<Route, ReturnType<typeof screen>> = {
  overview: screen(() => import('@/features/overview')), proxies: screen(() => import('@/features/proxies')), connections: screen(() => import('@/features/connections')), devices: screen(() => import('@/features/devices')),
  rules: screen(() => import('@/features/rules')), analytics: screen(() => import('@/features/analytics')), logs: screen(() => import('@/features/logs')), diagnostics: screen(() => import('@/features/dns')),
  core: screen(() => import('@/features/config')), settings: screen(() => import('@/features/settings')),
};
const Setup = screen(() => import('@/features/setup'));

const m = defineMessages({
  skip: ['К содержимому', 'Skip to content'], nav: ['Разделы', 'Sections'], find: ['Поиск и команды', 'Search and commands'], findShort: ['Поиск', 'Search'], switchCore: ['Сменить ядро', 'Switch core'], manage: ['Подключения', 'Connections to cores'],
  lost: ['Связь с ядром потеряна, переподключаюсь. Данные на экране устарели.', 'Connection to the core is lost, reconnecting. Data on screen is stale.'],
  denied: ['Ядро отвечает, но секрет больше не подходит. Данные на экране устарели.', 'The core answers but no longer accepts the secret. Data on screen is stale.'],
  mixed: ['Браузер не пускает страницу HTTPS к ядру по HTTP. Откройте панель с адреса самого ядра.', 'The browser blocks an HTTPS page from reaching a core over HTTP. Open the panel from the core itself.'],
  connecting: ['Подключение', 'Connecting'], online: ['На связи', 'Online'], offline: ['Нет связи', 'Offline'], stale: ['Переподключение', 'Reconnecting'],
  crash: ['Экран не открылся', 'This screen failed'], crashHint: ['Остальные разделы работают. Попробуйте открыть его ещё раз.', 'Other sections still work. Try opening it again.'], noPanel: ['Файлы панели сейчас недоступны. Попробуйте чуть позже.', 'The panel files are not available right now. Try again in a moment.'], viewOnly: ['Только просмотр', 'View only'],
});

export function useTheme() {
  const { theme, oled, accent, motion, lang } = useSettings();
  useEffect(() => {
    const q = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const r = document.documentElement; const dark = theme === 'dark' || (theme === 'system' && q.matches);
      r.dataset.theme = dark ? 'dark' : 'light'; r.dataset.accent = accent; r.dataset.oled = String(oled); r.dataset.motion = motion ? 'on' : 'off'; r.lang = lang;
      const bg = getComputedStyle(r).getPropertyValue('--bg').trim(); document.querySelectorAll('meta[name=theme-color]').forEach((x) => { x.removeAttribute('media'); x.setAttribute('content', bg); });
    };
    apply(); q.addEventListener('change', apply); return () => q.removeEventListener('change', apply);
  }, [theme, oled, accent, motion, lang]);
}

class Boundary extends Component<{ children: ReactNode; fallback: (reset: () => void, busy: boolean) => ReactNode }, { failed: boolean; busy: boolean }> {
  override state = { failed: false, busy: false };
  gone = false;
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(e: unknown) { console.error(e); }
  override componentWillUnmount() { this.gone = true; }
  /** The core that serves the panel may be restarting: a reload would then replace the panel with the browser's own error page. */
  reload = async () => {
    this.setState({ busy: true }); const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 5000);
    const ok = await fetch(location.href, { cache: 'no-store', signal: ctl.signal }).then((r) => r.ok, () => false); clearTimeout(timer);
    if (this.gone) return;
    if (ok) location.reload(); else { this.setState({ busy: false }); toast(getM(m).noPanel, 'bad'); }
  };
  override render() { return this.state.failed ? this.props.fallback(() => { if (codeMissing) void this.reload(); else this.setState({ failed: false }); }, this.state.busy) : this.props.children; }
}

const Mark = () => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><circle cx="12" cy="12" r="9.2" /><path d="M12 2.8c3.2 2.6 4.8 5.6 4.8 9.2s-1.6 6.6-4.8 9.2" /><circle cx="16.3" cy="9" r="2.3" fill="var(--accent)" stroke="none" /></svg>;

function StatusDot() {
  const s = useSession((x) => x.status); const t = useM(m);
  const [tone, label] = s === 'online' ? ['good', t.online] : s === 'connecting' ? ['fair', t.connecting] : s === 'lost' ? ['fair', t.stale] : ['down', t.offline];
  return <i className={`dot dot-${tone}`} role="img" aria-label={label} title={label} />;
}
function BackendMenu({ compact }: { compact?: boolean }) {
  const { backends, activeId, version } = useSession(); const t = useM(m); const b = backends.find((x) => x.id === activeId);
  return <Menu label={t.switchCore} items={[...backends.map((x) => ({ label: x.name || x.url, checked: x.id === activeId, onSelect: () => void connect(x.id) })), null, { label: t.manage, icon: ServerCog, onSelect: () => navigate('settings', { section: 'cores' }) }]}
    trigger={(p) => <button type="button" className={cx('core-btn', compact && 'is-compact')} {...p}><span className="sr-only">{t.switchCore}: </span><StatusDot /><span className="core-name"><b className="truncate">{b?.name}</b>{!compact && <small className="truncate">{version || '…'}</small>}</span><ChevronsUpDown size={14} /></button>} />;
}
function Speeds({ spark }: { spark?: boolean }) {
  const now = useTraffic((s) => s.now); const down = useTraffic((s) => s.down); const c = useM(common);
  return <div className="speeds num" aria-live="off">{spark && <Sparkline values={down.slice(-60)} color="var(--c1)" height={26} />}<div><span title={c.downloadTraffic}><i className="arr" style={{ color: 'var(--c1)' }}>↓</i>{speed(now.down)}</span><span title={c.upload}><i className="arr" style={{ color: 'var(--c2)' }}>↑</i>{speed(now.up)}</span></div></div>;
}
const toastHost = document.createElement('div');
toastHost.className = 'toasts'; toastHost.setAttribute('role', 'status'); toastHost.popover = 'manual';
function Toasts() {
  const items = useToasts((s) => s.items);
  // A popover stays above modal dialogs, but outside the topmost one its buttons are inert: move it along as dialogs open and close.
  useEffect(() => {
    const place = () => {
      const home = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
      if (toastHost.parentNode !== home) home.append(toastHost);
      if (!toastHost.showPopover) return;
      try { toastHost.hidePopover(); } catch { /* closed */ }
      if (items.length) toastHost.showPopover();
    };
    place(); if (!items.length) return;
    const o = new MutationObserver((l) => { if (l.some((r) => [...r.addedNodes, ...r.removedNodes].some((n) => n.nodeName === 'DIALOG'))) place(); });
    o.observe(document.body, { childList: true }); return () => o.disconnect();
  }, [items]);
  return createPortal(items.map((t) => <div key={t.id} className="toast"><span>{t.text}</span>{t.action && <button type="button" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}</div>), toastHost);
}
function Confirm() {
  const req = useConfirm((s) => s.req); const c = useM(common);
  const end = (ok: boolean) => { req?.resolve(ok); useConfirm.setState({ req: null }); };
  return <Sheet open={!!req} onClose={() => end(false)} title={req?.title ?? ''} size="dialog" footer={<><Button onClick={() => end(false)}>{c.cancel}</Button><Button variant={req?.danger ? 'danger' : 'primary'} onClick={() => end(true)}>{req?.confirmLabel}</Button></>}><p className="muted" style={{ whiteSpace: 'pre-line' }}>{req?.body}</p></Sheet>;
}

export function App() {
  useTheme();
  const { route } = useLocation(); const { status, epoch, error } = useSession(); const t = useM(m); const n = useM(navMsgs); const c = useM(common);
  const [more, setMore] = useState(false); const palette = usePalette(); const viewOnly = useSettings((s) => s.viewOnly);
  // keep the shell (with a banner) once data has been shown; a dead core must not lock the user out of settings
  const shell = epoch > 0 && status !== 'idle' ? true : status === 'online';
  // Failures and log-based routes are useful only if collected before the user goes looking for them.
  useEffect(() => { if (shell) void import('@/stores/logs').then((l) => l.startLogs()); }, [shell]);
  // On a low screen the side menu scrolls: keep the current section in sight.
  useEffect(() => { document.querySelector('.side .nav-link.is-on')?.scrollIntoView({ block: 'nearest' }); }, [route, shell]);
  // Back and shortcuts can change the section under an open window that belongs to the previous one.
  useEffect(() => { setMore(false); usePalette.getState().set(false); dismissConfirm(); }, [route]);
  const Page = pages[route];
  if (!shell || !activeBackend()) return <><Boundary fallback={(reset, busy) => <Empty icon={WifiOff} title={t.crash} action={<Button busy={busy} onClick={reset}>{c.retry}</Button>} />}><Suspense fallback={null}><Setup /></Suspense></Boundary><Toasts /><Confirm /></>;
  const link = (r: Route, I: (typeof NAV)[number]['icon'], cls = '') => <a key={r} href={href(r)} className={cx('nav-link', cls, route === r && 'is-on')} aria-current={route === r ? 'page' : undefined} title={n[r]} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); setMore(false); if (route === r) scrollTo({ top: 0, behavior: glide() }); else navigate(r); }}><I size={19} strokeWidth={1.8} /><span>{n[r]}</span></a>;
  return (
    <div className="app">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t.skip}</a>
      <aside className="side">
        <div className="brand"><Mark /><span>Meridian</span></div>
        <button type="button" className="find" onClick={() => palette.set(true)} title={t.find}><Search size={16} /><span>{t.findShort}</span><kbd>Ctrl K</kbd></button>
        <nav aria-label={t.nav}>{NAV.map((x) => link(x.route, x.icon))}</nav>
        <div className="side-foot"><Speeds spark /><BackendMenu /></div>
      </aside>
      <header className="top"><BackendMenu compact /><Speeds /><button type="button" className="icon-btn" aria-label={t.find} onClick={() => palette.set(true)}><Search size={19} /></button></header>
      <main id="main" tabIndex={-1}>
        {status !== 'online' && epoch > 0 && <div className="banner" role="alert"><WifiOff size={16} /><span className="grow">{error?.kind === 'unauthorized' ? t.denied : error?.kind === 'mixed' ? t.mixed : t.lost}</span>{error?.kind === 'unauthorized' && <Button variant="ghost" onClick={() => navigate('settings', { section: 'cores' })}>{t.manage}</Button>}<Button variant="ghost" onClick={reconnect}>{c.retry}</Button></div>}
        {viewOnly && <div className="banner is-quiet"><span className="grow">{t.viewOnly}</span><Button variant="ghost" onClick={() => navigate('settings', { section: 'safety' })}>{c.settings}</Button></div>}
        <Boundary key={route} fallback={(reset, busy) => <Empty icon={WifiOff} title={t.crash} action={<Button busy={busy} onClick={reset}>{c.retry}</Button>}>{t.crashHint}</Empty>}>
          <Suspense fallback={<div className="col" style={{ gap: 14 }}><Skeleton h={30} w={180} /><Skeleton h={120} r={14} /><Skeleton h={220} r={14} /></div>}><Page /></Suspense>
        </Boundary>
      </main>
      <nav className="tabs" aria-label={t.nav}>{NAV.slice(0, 4).map((x) => link(x.route, x.icon, 'tab'))}<button type="button" className={cx('nav-link tab', NAV.slice(4).some((x) => x.route === route) && 'is-on')} aria-haspopup="dialog" onClick={() => setMore(true)}><Ellipsis size={19} /><span>{c.more}</span></button></nav>
      <Sheet open={more} onClose={() => setMore(false)} title={c.more}><div className="more">{NAV.slice(4).map((x) => link(x.route, x.icon))}</div></Sheet>
      <Palette /><Confirm /><Toasts />
    </div>
  );
}
