import { Activity, CircleX, CornerDownLeft, MonitorSmartphone, Moon, RefreshCw, Waypoints } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { api } from '@/api/client';
import { defineMessages, useM } from '@/i18n';
import { isGroup, nowOf, selectNode, testAll, useProxies } from '@/stores/proxies';
import { changeMode } from '@/stores/pending';
import { useSettings } from '@/stores/settings';
import { type Icon, SearchField, Sheet } from '@/ui';
import { confirm, toast } from '@/ui/toast';
import { compileFilter } from './hooks';
import { NAV, navMsgs } from './nav';
import { navigate } from './router';

export const usePalette = create<{ open: boolean; set: (v: boolean) => void }>()((set) => ({ open: false, set: (open) => set({ open }) }));
const m = defineMessages({
  title: ['Поиск и команды', 'Search and commands'], ph: ['Раздел, группа, узел, устройство', 'Section, group, node, device'], none: ['Ничего не нашлось', 'No matches'], open: ['Открыть', 'Open'],
  test: ['Проверить задержку всех узлов', 'Test latency of all nodes'], theme: ['Переключить тему', 'Toggle theme'], closeAll: ['Закрыть все соединения', 'Close all connections'], closeBody: ['Загрузки и звонки прервутся. Приложения обычно подключаются заново сами.', 'Downloads and calls will be interrupted. Apps usually reconnect by themselves.'], close: ['Закрыть все', 'Close all'],
  flush: ['Очистить кэш DNS', 'Flush DNS cache'], done: ['Готово', 'Done'], failed: ['Не удалось выполнить', 'Failed'], rule: ['Режим: по правилам', 'Mode: rules'], global: ['Режим: всё через GLOBAL', 'Mode: global'], direct: ['Режим: всё напрямую', 'Mode: direct'],
});
interface Item { key: string; label: string; hint?: string; icon: Icon; run: () => void; words?: string }

export function Palette() {
  const { open, set } = usePalette();
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') { e.preventDefault(); set(!usePalette.getState().open); return; }
      const el = e.target as HTMLElement; const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable;
      if (typing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open], [role=menu]')) return;
      if (e.key === '/') { const s = document.querySelector<HTMLElement>('main [data-search]'); if (s) { e.preventDefault(); s.focus(); } }
      else if (/^[0-9]$/.test(e.key)) { const n = NAV[(Number(e.key) + 9) % 10]; if (n) navigate(n.route); }
    };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, [set]);
  return open ? <Inner onClose={() => set(false)} /> : null;
}
function Inner({ onClose }: { onClose: () => void }) {
  const t = useM(m); const n = useM(navMsgs); const { map, groups } = useProxies(); const { deviceNames, viewOnly } = useSettings();
  const [q, setQ] = useState(''); const [at, setAt] = useState(0); const list = useRef<HTMLUListElement>(null);
  const items = useMemo(() => {
    const act = (f: () => Promise<unknown>) => () => void f().then(() => toast(t.done, 'good'), () => toast(t.failed, 'bad'));
    const out: Item[] = NAV.map((x) => ({ key: x.route, label: n[x.route], icon: x.icon, run: () => navigate(x.route), hint: t.open }));
    if (!viewOnly) out.push(
      { key: 'test', label: t.test, icon: Activity, run: () => void testAll() }, { key: 'rule', label: t.rule, icon: Waypoints, run: () => void changeMode('rule') }, { key: 'global', label: t.global, icon: Waypoints, run: () => void changeMode('global') }, { key: 'direct', label: t.direct, icon: Waypoints, run: () => void changeMode('direct') },
      { key: 'flush', label: t.flush, icon: RefreshCw, run: act(api.flushDns) },
      { key: 'close', label: t.closeAll, icon: CircleX, run: () => void confirm({ title: t.closeAll, body: t.closeBody, confirmLabel: t.close, danger: true }).then((ok) => { if (ok) act(api.closeAllConnections)(); }) });
    out.push({ key: 'theme', label: t.theme, icon: Moon, run: () => useSettings.getState().set({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }) });
    const f = compileFilter(q);
    const res = out.filter((x) => f.test(x.label));
    if (q.trim()) {
      for (const g of groups) if (f.test(g)) res.push({ key: `g:${g}`, label: g, hint: nowOf(map[g]), icon: Waypoints, run: () => navigate('proxies', { group: g }) });
      for (const [ip, name] of Object.entries(deviceNames)) if (f.test(`${name} ${ip}`)) res.push({ key: `d:${ip}`, label: name, hint: ip, icon: MonitorSmartphone, run: () => navigate('devices', { ip }) });
      if (!viewOnly) outer: for (const g of groups) { const p = map[g]; if (!isGroup(p) || p.type !== 'Selector' || p.hidden) continue; for (const x of p.all) { if (res.length > 60) break outer; if (x !== p.now && f.test(`${g} ${x}`)) res.push({ key: `s:${g}:${x}`, label: x, hint: `→ ${g}`, icon: CornerDownLeft, run: () => void selectNode(g, x) }); } }
    }
    return res.slice(0, 60);
  }, [q, map, groups, deviceNames, viewOnly, t, n]);
  const cur = Math.min(at, items.length - 1);
  useEffect(() => { list.current?.children[cur]?.scrollIntoView({ block: 'nearest' }); }, [cur]);
  const go = (i: number) => { const x = items[i]; if (!x) return; onClose(); setTimeout(x.run); };
  return (
    <Sheet open onClose={onClose} title={t.title} size="dialog">
      <div className="pal">
        <SearchField autoFocus value={q} onChange={(v) => { setQ(v); setAt(0); }} placeholder={t.ph} role="combobox" aria-expanded aria-controls="pal-list" aria-activedescendant={items[cur] ? `pal-${cur}` : undefined} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt((cur + 1) % items.length); } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((cur - 1 + items.length) % items.length); } else if (e.key === 'Enter') { e.preventDefault(); go(cur); } }} />
        <ul ref={list} id="pal-list" role="listbox" aria-label={t.title}>{items.map((x, i) => <li key={x.key} id={`pal-${i}`} role="option" aria-selected={i === cur} onPointerMove={() => i !== cur && setAt(i)} onClick={() => go(i)}><x.icon size={17} /><span className="wrap-any">{x.label}</span>{x.hint && <small className="truncate">{x.hint}</small>}</li>)}</ul>
        <p role="status" className="muted" style={items.length ? undefined : { padding: 12 }}>{!items.length && t.none}</p>
      </div>
    </Sheet>
  );
}
