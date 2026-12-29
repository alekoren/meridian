import { Copy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { defineMessages, getM, plural, useM } from '@/i18n';
import { isIp } from '@/lib/domain';
import { dateTime } from '@/lib/format';
import { useFailures, useLogs } from '@/stores/logs';
import { chainOf, isGroup, memberReading, testUrlOf, useProxies } from '@/stores/proxies';
import { useRules } from '@/stores/rules';
import { activeBackend, useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';
import { Button, Sheet, SettingRow, Switch } from '@/ui';
import { copy } from '@/ui/toast';
import { buildReport, Redactor } from './report';
import { causeMsgs, m } from './words';

const w = defineMessages({
  title: ['Отчёт Meridian', 'Meridian report'], core: ['ядро', 'core'], mode: ['Режим', 'Mode'], made: ['Составлен', 'Made'], groups: ['Группы', 'Groups'], subs: ['Подписки', 'Subscriptions'], sets: ['Наборы правил', 'Rule sets'], errors: ['Последние ошибки из журнала', 'Latest errors from the log'], none: ['нет', 'none'], noAnswer: ['не отвечает', 'no answer'], ms: ['мс', 'ms'], ruleWord: ['правило', 'rule'],
  rules: [(n: number, off: number) => `Правил: ${n}, выключено: ${off}`, (n: number, off: number) => `Rules: ${n}, off: ${off}`], failures: [(s: string) => `Не открылось с ${s}, пока открыта панель`, (s: string) => `Failed since ${s} while the panel was open`], nodes: [(n: number) => `${n} ${plural(n, 'узел', 'узла', 'узлов')}`, (n: number) => `${n} ${n === 1 ? 'node' : 'nodes'}`], entries: [(n: number) => `${n} ${plural(n, 'запись', 'записи', 'записей')}`, (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`], updated: [(s: string) => `обновлено ${s}`, (s: string) => `updated ${s}`], never: ['никогда', 'never'],
  node: ['узел', 'node'], address: ['адрес', 'address'], site: ['сайт', 'site'], link: ['ссылка', 'link'], hidden: ['скрыто', 'hidden'], device: ['устройство', 'device'], subscription: ['подписка', 'subscription'],
});
function make(showSites: boolean): string {
  const t = getM(w); const causes = getM(causeMsgs); const p = useProxies.getState(); const r = useRules.getState(); const s = useSession.getState(); const b = activeBackend(); const when = (x: string) => (Date.parse(x) > 0 ? dateTime(x) : t.never);
  const nodes = Object.values(p.nodes).filter((n) => !isGroup(n) && !/^(DIRECT|REJECT(-DROP)?|PASS(-RULE)?|COMPATIBLE)$/.test(n.name)).map((n) => n.name);
  const names = Object.values(useSettings.getState().deviceNames);
  let host = ''; try { host = new URL(b?.url ?? '').hostname; } catch { /* no address to hide */ }
  const red = new Redactor(t, { nodes, secrets: [b?.secret, host, b?.name, ...names].filter((x) => (x?.length ?? 0) > 2) });
  const failures = useFailures.getState().items; const lines = useLogs.getState().lines;
  return buildReport({
    core: s.version, panel: __APP_VERSION__, mode: s.configs?.mode ?? '?', at: dateTime(Date.now()), since: dateTime(useLogs.getState().since ?? Date.now()),
    groups: p.groups.filter((g) => g !== 'GLOBAL').map((g) => ({ name: g, type: p.map[g]!.type, path: chainOf(p.map, g).slice(1), ms: memberReading(p, g, testUrlOf(p.map[g])).ms })),
    subscriptions: p.providers.map((x) => ({ name: x.name, nodes: x.proxies.length, updated: when(x.updatedAt ?? ''), error: p.providerErrors[x.name] })),
    sets: r.providers.map((x) => ({ name: x.name, count: x.ruleCount, updated: when(x.updatedAt), error: r.updateErrors[x.name] })),
    rules: r.rules.length, disabledRules: r.rules.filter((x) => x.extra?.disabled).length,
    failures: failures.filter((f) => !f.blocked).slice(0, 25).map((f) => ({ host: f.host, ip: isIp(f.host), count: f.count, cause: causes[f.cause], group: f.group, rule: [f.rule, f.payload].filter(Boolean).join(' '), devices: Object.keys(f.devices), raw: f.raw })),
    errors: lines.filter((l) => l.level === 'error' || (l.level === 'warning' && !l.text.startsWith('['))).slice(-20).map((l) => `${l.time} ${l.text}`), showSites,
  }, t, red);
}
export function Report({ onClose }: { onClose: () => void }) {
  const t = useM(m); const [sites, setSites] = useState(false); const text = useMemo(() => make(sites), [sites]);
  return (
    <Sheet open size="wide" onClose={onClose} title={t.repTitle} subtitle={t.repSub} footer={<Button variant="primary" icon={Copy} onClick={() => void copy(text)}>{t.repCopy}</Button>}>
      <SettingRow label={t.repSites} hint={t.repSitesHint}><Switch label={t.repSites} checked={sites} onChange={setSites} /></SettingRow>
      <pre className="dgn-report mono" tabIndex={0} aria-label={t.repText}>{text}</pre>
    </Sheet>
  );
}
