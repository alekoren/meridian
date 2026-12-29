import { Copy, Eraser, Globe, Power, RefreshCw, Undo2, UploadCloud } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { useCanWrite } from '@/app/hooks';
import { useParam } from '@/app/router';
import { api, ApiError } from '@/api/client';
import type { Configs, LogLevel, Mode } from '@/api/types';
import { common, defineMessages, getM, useM } from '@/i18n';
import { changeMode, forgetPending, forgetReread, loadPending, modeRisk, readPath, reconcilePending, setConfig, toYaml, usePending } from '@/stores/pending';
import { reconnect, refreshConfigs, useSession } from '@/stores/session';
import { Badge, Button, Card, KeyValues, PageHeader, Segmented, Select, SettingRow, Skeleton, Switch } from '@/ui';
import { copy, confirm, toast } from '@/ui/toast';
import './config.css';

const m = defineMessages({
  title: ['Ядро', 'Core'],
  temp: ['Изменения действуют до перезапуска ядра или перечитывания конфига. Чтобы сохранить их, исправьте значения в файле конфигурации на роутере. Строку добавляйте, только если такого ключа там нет: повтор ключа не даст ядру запуститься. В блоке tun меняйте только эти строки. Потом нажмите «Перечитать конфиг»: ошибка в файле будет видна сразу.', 'Changes last until the core restarts or re-reads its config. To keep them, edit the values in the config file on the router. Add a line only if that key is missing: a repeated key stops the core from starting. Inside tun, change only these lines. Then press “Re-read the config”: a mistake in the file shows at once.'],
  changed: ['Изменено с этого устройства', 'Changed from this device'], copyYaml: ['Копировать YAML', 'Copy YAML'], undo: ['Вернуть как было', 'Put back'], forget: ['Уже сохранено в файле', 'Already saved in the file'],
  traffic: ['Обработка трафика', 'Traffic handling'], mode: ['Режим', 'Mode'], rule: ['По правилам', 'Rules'], global: ['Глобальный', 'Global'], direct: ['Напрямую', 'Direct'],
  modeHint: ['Новый режим касается новых соединений.', 'A new mode applies to new connections.'],
  sniff: ['Определять домены (sniffing)', 'Detect domains (sniffing)'], sniffHint: ['Ядро читает имя сайта из начала соединения, чтобы сработали доменные правила. Работает, только если sniffer включён в файле.', 'Reads the site name from the start of a connection so that domain rules match. Works only if sniffer is enabled in the file.'],
  ipv6Hint: ['Если провайдер или узлы не поддерживают IPv6, выключение убирает задержки при открытии сайтов.', 'If your ISP or nodes lack IPv6, turning this off removes delays when opening sites.'],
  conc: ['Параллельное подключение', 'Concurrent dialing'], concHint: ['Подключаться ко всем адресам сайта сразу и брать самый быстрый.', 'Dial all addresses of a site at once and use the fastest.'],
  undoAsk: ['Вернуть прежние значения?', 'Put the old values back?'], lanOff: ['Закрыть доступ из локальной сети?', 'Turn off access from the LAN?'], lanOffBody: ['Устройства, на которых прокси указан вручную, потеряют связь через него.', 'Devices with the proxy set by hand will lose connection through it.'],
  lan: ['Доступ из локальной сети', 'Access from the LAN'], lanHint: ['Разрешает другим устройствам подключаться к портам прокси. На прозрачный перехват не влияет.', 'Lets other devices use the proxy ports. Does not affect transparent interception.'],
  proc: ['Определение процессов', 'Process detection'], procHint: ['На роутере обычно не нужно: видны только процессы самого роутера.', 'Usually not needed on a router: only its own processes are visible.'], strict: ['По необходимости', 'When needed'], always: ['Всегда', 'Always'], never: ['Выключено', 'Off'],
  log: ['Подробность журнала ядра', 'Core log level'], logHint: ['На экран «Журнал» не влияет: там уровень выбирается отдельно.', 'Does not affect the Logs screen, which has its own level.'],
  tun: ['TUN', 'TUN'], tunOn: ['Виртуальный интерфейс', 'Virtual interface'], tunOff: ['Выключить TUN?', 'Turn TUN off?'], tunOffBody: ['Если трафик домашней сети идёт через TUN, интернет на устройствах может пропасть, а сайты увидят адрес провайдера.', 'If home traffic goes through TUN, devices may lose internet and sites will see your ISP address.'], disable: ['Выключить', 'Turn off'],
  stack: ['Сетевой стек', 'Network stack'], device: ['Интерфейс', 'Interface'], hijack: ['Перехват DNS', 'DNS hijack'], autoRoute: ['Маршруты', 'Routes'], auto: ['автоматически', 'automatic'], manual: ['настроены вручную', 'set manually'],
  ports: ['Порты', 'Ports'], portsHint: ['0 выключает порт. После применения панель перечитает настройки и покажет порты, которые не открылись.', '0 turns a port off. After applying, the panel re-reads the settings and shows ports that failed to open.'],
  portsAsk: ['Изменить порты?', 'Change the ports?'], portsBody: ['Устройства, настроенные на старые порты, потеряют связь.', 'Devices set to the old ports will lose connection.'], tpBody: ['Порты Redir и TProxy используются правилами файрвола роутера. Если правила остались на старом порту, интернет в доме пропадёт до исправления.', 'The Redir and TProxy ports are used by the router firewall. If its rules still point at the old port, the home loses internet until fixed.'],
  badPort: ['Порт: число от 0 до 65535', 'Port: a number from 0 to 65535'], dupPort: ['Порты не должны совпадать', 'Ports must be different'],
  applied: ['Применено до перезапуска', 'Applied until restart'],
  care: ['Обслуживание', 'Maintenance'], flushDns: ['Очистить кэш DNS', 'Clear DNS cache'], flushFake: ['Очистить fake-ip', 'Clear fake-ip'], flushFakeBody: ['Устройства ещё помнят старые подменные адреса, поэтому часть сайтов может не открываться, пока кэш DNS на них не обновится.', 'Devices still remember old fake addresses, so some sites may fail until their own DNS cache expires.'], flushFakeAsk: ['Очистить соответствия fake-ip?', 'Clear fake-ip mappings?'], clear: ['Очистить', 'Clear'], cleared: ['Кэш очищен', 'Cache cleared'],
  geo: ['Обновить базы GeoIP и GeoSite', 'Update GeoIP and GeoSite'], geoHint: ['Ядро скачает файлы из адресов в конфиге. Может занять пару минут.', 'The core downloads the files listed in its config. May take a couple of minutes.'], geoDone: ['Базы обновлены', 'Databases updated'], update: ['Обновить', 'Update'],
  reload: ['Перечитать конфиг', 'Re-read the config'], reloadGo: ['Перечитать', 'Re-read'], reloadHint: ['Применяет файл с роутера без остановки. Порты, секрет и адрес панели так не меняются, для них нужен перезапуск.', 'Applies the file from the router without stopping. Ports, secret and panel address need a restart.'], reloadAsk: ['Перечитать файл конфигурации?', 'Re-read the config file?'], reloadBody: ['Временные изменения (кроме портов и доступа из локальной сети), отключённые правила и счётчики сбросятся, соединения через подписки закроются. При ошибке в файле останется текущая конфигурация.', 'Temporary changes (except ports and LAN access), disabled rules and counters reset, connections via subscriptions close. If the file has an error, the current configuration stays.'], reloaded: ['Конфиг перечитан', 'Config re-read'],
  restart: ['Перезапустить ядро', 'Restart the core'], restartHint: ['Все соединения прервутся на несколько секунд.', 'All connections drop for a few seconds.'], restartAsk: ['Перезапустить ядро?', 'Restart the core?'], restartBody: ['Если в файле конфигурации ошибка, ядро не запустится, и панель пропадёт вместе с ним. Тогда понадобится доступ к роутеру по SSH.', 'If the config file has an error, the core will not start and the panel goes with it. You would then need SSH access to the router.'], restartGo: ['Перезапустить', 'Restart'], restarting: ['Ядро перезапускается', 'The core is restarting'], back: ['Ядро снова на связи', 'The core is back'], notBack: ['Ядро не вернулось за минуту. Проверьте его на роутере.', 'The core did not return within a minute. Check it on the router.'],
  upgrade: ['Обновить ядро', 'Upgrade the core'], upgradeHint: ['Ядро скачает новую версию с GitHub и перезапустится. Копия старой останется в meta-backup.', 'Downloads a new version from GitHub and restarts. The old one is kept in meta-backup.'], upgradeAsk: ['Обновить ядро?', 'Upgrade the core?'], upgradeBody: ['Интернет через ядро прервётся. Если Mihomo установлен пакетом (XKeen, OpenWrt), лучше обновлять его тем же способом: на флеш-памяти может не хватить места, а откат возможен только вручную.', 'Traffic through the core will be interrupted. If Mihomo came as a package (XKeen, OpenWrt), upgrade it the same way: flash may lack space and rollback is manual.'], latest: ['Уже установлена последняя версия', 'Already the latest version'], same: ['Тот же канал', 'Same channel'], stable: ['Стабильная', 'Stable'], alpha: ['Alpha', 'Alpha'],
  tryTitle: ['Проверить конфиг без сохранения', 'Try a config without saving'], tryHint: ['Вставьте полный YAML. Ядро применит его до перезапуска, а при ошибке в тексте покажет её и оставит всё как есть. Порты и доступ из локальной сети так не меняются. Файл на роутере не изменится.', 'Paste a full YAML. The core uses it until restart; if it has an error, you see it and nothing changes. Ports and LAN access do not change this way. The file on the router stays as is.'], tryGo: ['Применить до перезапуска', 'Apply until restart'], tryAsk: ['Применить этот конфиг?', 'Apply this config?'], tryBody: ['Правила, группы и TUN заменятся целиком. Если в тексте нет нужных прокси или правил, интернет в сети может пропасть. Вернуть прежнее: «Перечитать конфиг» или перезапуск.', 'Rules, groups and TUN are replaced entirely. If the text lacks needed proxies or rules, the network may lose internet. To go back: “Re-read the config” or restart.'],
  na: ['Эта версия ядра так не умеет', 'This core version cannot do that'], view: ['Включён режим просмотра: менять настройки ядра нельзя.', 'View-only mode is on: core settings cannot be changed.'],
});
const why = (e: unknown) => { if (e instanceof ApiError && e.kind === 'aborted') return; const t = getM(m); toast(e instanceof ApiError ? (e.kind === 'unsupported' ? t.na : e.message) : String(e), 'bad'); };
const LABELS: Record<string, string> = { 'mixed-port': 'HTTP + SOCKS5 (mixed)', port: 'HTTP', 'socks-port': 'SOCKS5', 'redir-port': 'Redir', 'tproxy-port': 'TProxy' };
const PORTS = Object.keys(LABELS); const FIREWALL = ['redir-port', 'tproxy-port'];
const show = (v: unknown) => (v === true ? 'true' : v === false ? 'false' : v === '' || v == null ? '–' : String(v));

function Pending() {
  const t = useM(m); const changes = usePending((s) => s.changes); const [busy, setBusy] = useState(false); const write = useCanWrite(); const list = Object.entries(changes);
  if (!list.length) return null;
  const undo = async () => {
    const back = (k: string) => changes[k]?.from; const ports = list.filter(([k]) => PORTS.includes(k));
    const risks = [back('tun.enable') === false && t.tunOffBody, ports.length > 0 && (ports.some(([k]) => FIREWALL.includes(k)) ? t.tpBody : t.portsBody), back('allow-lan') === false && t.lanOffBody, modeRisk(back('mode'))].filter(Boolean);
    if (risks.length && !(await confirm({ title: t.undoAsk, body: risks.join(' '), confirmLabel: t.undo, danger: true }))) return;
    setBusy(true); await setConfig(Object.fromEntries(list.map(([k, v]) => [k, v.from]))); setBusy(false);
  };
  return (
    <Card title={t.changed} className="cfg-pending">
      <ul className="cfg-diff mono">{list.map(([k, v]) => <li key={k}><span>{k}</span><span><s className="faint">{show(v.from)}</s> <b>{show(v.to)}</b></span></li>)}</ul>
      <p className="form-hint">{t.temp}</p>
      <div className="cfg-actions"><Button variant="primary" icon={Copy} onClick={() => void copy(toYaml(changes))}>{t.copyYaml}</Button>{write && <Button icon={Undo2} busy={busy} onClick={undo}>{t.undo}</Button>}<Button variant="ghost" onClick={forgetPending}>{t.forget}</Button></div>
    </Card>
  );
}
function Toggle({ path, label, hint, cfg, before }: { path: string; label: string; hint?: string; cfg: Configs; before?: (v: boolean) => Promise<boolean> }) {
  const write = useCanWrite(); const [want, setWant] = useState<boolean | null>(null);
  const run = async (v: boolean) => { if (before && !(await before(v))) return; setWant(v); await setConfig({ [path]: v }); setWant(null); };
  return <SettingRow label={label} hint={hint}><Switch label={label} checked={want ?? !!readPath(cfg, path)} disabled={!write || want !== null} onChange={run} /></SettingRow>;
}
function Ports({ cfg }: { cfg: Configs }) {
  const t = useM(m); const c = useM(common); const write = useCanWrite(); const init = () => Object.fromEntries(PORTS.map((p) => [p, String(readPath(cfg, p) ?? 0)]));
  const [v, setV] = useState<Record<string, string>>(init); const [busy, setBusy] = useState(false);
  const sig = PORTS.map((p) => readPath(cfg, p)).join();
  // biome-ignore lint: reset the form whenever the core reports other ports
  useEffect(() => setV(init()), [sig]);
  const changed = PORTS.filter((p) => v[p] !== String(readPath(cfg, p) ?? 0));
  const bad = PORTS.some((p) => !/^\d{1,5}$/.test(v[p] ?? '') || Number(v[p]) > 65535); const used = PORTS.map((p) => Number(v[p])).filter(Boolean); const dup = new Set(used).size !== used.length;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (bad || dup || !changed.length) return;
    const firewall = changed.some((p) => FIREWALL.includes(p));
    if (!(await confirm({ title: t.portsAsk, body: firewall ? t.tpBody : t.portsBody, confirmLabel: c.apply, danger: true }))) return;
    setBusy(true); await setConfig(Object.fromEntries(changed.map((p) => [p, Number(v[p])]))); setBusy(false);
  };
  return (
    <Card title={t.ports}>
      <form onSubmit={save} className="col" style={{ gap: 12 }}>
        <div className="cfg-ports">{PORTS.map((p) => <label key={p}><span>{LABELS[p]}</span><span className="field"><input className="num" inputMode="numeric" maxLength={5} value={v[p]} disabled={!write} onChange={(e) => setV({ ...v, [p]: e.target.value.replace(/\D/g, '') })} /></span></label>)}</div>
        <p className={bad || dup ? 'form-error' : 'form-hint'}>{bad ? t.badPort : dup ? t.dupPort : t.portsHint}</p>
        {changed.length > 0 && <div className="cfg-actions"><Button variant="primary" type="submit" busy={busy} disabled={bad || dup}>{c.apply}</Button><Button onClick={() => setV(init())}>{c.cancel}</Button></div>}
      </form>
    </Card>
  );
}
/** null = the user switched to another core meanwhile; 'refused' = it is back with another secret */
async function waitForCore(): Promise<boolean | 'refused' | null> {
  const id = useSession.getState().activeId; const other = () => useSession.getState().activeId !== id; const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await wait(2500);
  for (const end = Date.now() + 60_000; Date.now() < end; await wait(1500)) { if (other()) return null; try { await api.version(); return other() ? null : true; } catch (e) { if (e instanceof ApiError && e.kind === 'aborted') return null; if (e instanceof ApiError && e.kind === 'unauthorized') return other() ? null : 'refused'; } }
  return false;
}
function Care() {
  const t = useM(m); const [busy, setBusy] = useState(''); const [channel, setChannel] = useState<'' | 'release' | 'alpha'>(''); const off = !!busy;
  const run = async (id: string, f: () => Promise<unknown>, done?: string) => { setBusy(id); try { await f(); if (done) toast(done, 'good'); } catch (e) { why(e); } finally { setBusy(''); } };
  const comeBack = async () => { toast(t.restarting); const ok = await waitForCore(); if (ok === null) return; if (ok === 'refused') { forgetPending(); return; } /* the banner asks for the secret */ toast(ok ? t.back : t.notBack, ok ? 'good' : 'bad'); if (ok) { forgetPending(); reconnect(); } };
  const row = (id: string, label: string, hint: string | undefined, icon: typeof Power, action: string, go: () => void, danger?: boolean, extra?: ReactNode) => <SettingRow label={label} hint={hint}><div className={extra ? "row setting-stack" : "row"}>{extra}<Button icon={icon} variant={danger ? 'danger' : 'soft'} busy={busy === id} disabled={off} onClick={go}>{action}</Button></div></SettingRow>;
  return (
    <Card title={t.care} id="care">
      {row('dns', t.flushDns, undefined, Eraser, t.clear, () => void run('dns', api.flushDns, t.cleared))}
      {row('fake', t.flushFake, undefined, Eraser, t.clear, async () => { if (await confirm({ title: t.flushFakeAsk, body: t.flushFakeBody, confirmLabel: t.clear })) void run('fake', api.flushFakeIp, t.cleared); })}
      {row('geo', t.geo, t.geoHint, Globe, t.update, () => void run('geo', api.updateGeo, t.geoDone))}
      {row('reload', t.reload, t.reloadHint, RefreshCw, t.reloadGo, async () => { if (await confirm({ title: t.reloadAsk, body: t.reloadBody, confirmLabel: t.reloadGo })) void run('reload', async () => { await api.putConfigs({}, false); forgetReread(); reconnect(); }, t.reloaded); })}
      {row('upgrade', t.upgrade, t.upgradeHint, UploadCloud, t.update, async () => {
        if (!(await confirm({ title: t.upgradeAsk, body: t.upgradeBody, confirmLabel: t.update, danger: true }))) return;
        void run('upgrade', async () => { try { await api.upgradeCore(channel || undefined); } catch (e) { if (e instanceof ApiError && /already using latest/i.test(e.message)) { toast(t.latest); return; } throw e; } await comeBack(); });
      }, false, <Select label={t.upgrade} value={channel} onChange={setChannel} options={[{ value: '', label: t.same }, { value: 'release', label: t.stable }, { value: 'alpha', label: t.alpha }]} />)}
      {row('restart', t.restart, t.restartHint, Power, t.restartGo, async () => { if (await confirm({ title: t.restartAsk, body: t.restartBody, confirmLabel: t.restartGo, danger: true })) void run('restart', async () => { await api.restart(); await comeBack(); }); }, true)}
    </Card>
  );
}
function TryConfig() {
  const t = useM(m); const [text, setText] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!(await confirm({ title: t.tryAsk, body: t.tryBody, confirmLabel: t.tryGo, danger: true }))) return;
    setBusy(true); setErr('');
    try { await api.putConfigs({ payload: text }, false); toast(t.applied, 'good'); forgetReread(); reconnect(); } catch (e) { if (!(e instanceof ApiError && e.kind === 'aborted')) setErr(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };
  return <details className="card cfg-try"><summary>{t.tryTitle}</summary><div className="col"><p className="form-hint">{t.tryHint}</p><textarea className="mono" aria-label="YAML" rows={12} spellCheck={false} autoCapitalize="off" value={text} onChange={(e) => setText(e.target.value)} placeholder={'mode: rule\nproxies: …'} />{err && <p className="form-error mono wrap-any" role="alert">{err}</p>}<div><Button busy={busy} disabled={!text.trim()} onClick={go}>{t.tryGo}</Button></div></div></details>;
}
export default function CorePage() {
  const t = useM(m); const c = useM(common); const cfg = useSession((s) => s.configs); const version = useSession((s) => s.version); const epoch = useSession((s) => s.epoch); const write = useCanWrite(); const [section] = useParam('section');
  useEffect(() => { loadPending(); void refreshConfigs().catch(() => {}); }, [epoch]);
  useEffect(() => { if (cfg) reconcilePending(cfg); }, [cfg]);
  useEffect(() => { if (section && cfg) document.getElementById(section)?.scrollIntoView({ block: 'start' }); }, [section, !cfg]);
  const stacks = useMemo(() => [...new Set(['gVisor', 'System', 'Mixed', cfg?.tun.stack].filter(Boolean) as string[])], [cfg]);
  if (!cfg) return <><PageHeader title={t.title} /><Skeleton h={300} r={14} /></>;
  const tun = cfg.tun;
  return (
    <>
      <PageHeader title={t.title} meta={version} actions={tun.enable ? <Badge tone="good">TUN</Badge> : undefined} />
      {!write && <p className="form-hint cfg-view">{t.view}</p>}
      <div className="cfg-grid">
        <div className="cfg-col">
          <Pending />
          <Card title={t.traffic} id="traffic">
            <SettingRow label={t.mode} hint={t.modeHint}><Segmented<Mode> disabled={!write} label={t.mode} value={cfg.mode} onChange={(v) => { if (write && v !== cfg.mode) void changeMode(v); }} options={[{ value: 'rule', label: t.rule }, { value: 'global', label: t.global }, { value: 'direct', label: t.direct }]} /></SettingRow>
            <Toggle cfg={cfg} path="sniffing" label={t.sniff} hint={t.sniffHint} />
            <Toggle cfg={cfg} path="ipv6" label="IPv6" hint={t.ipv6Hint} />
            <Toggle cfg={cfg} path="tcp-concurrent" label={t.conc} hint={t.concHint} />
            <Toggle cfg={cfg} path="allow-lan" label={t.lan} hint={t.lanHint} before={async (v) => v || confirm({ title: t.lanOff, body: t.lanOffBody, confirmLabel: t.disable, danger: true })} />
            {write && <><SettingRow label={t.proc} hint={t.procHint}><Select label={t.proc} value={cfg['find-process-mode']} onChange={(v) => void setConfig({ 'find-process-mode': v })} options={[{ value: 'strict', label: t.strict }, { value: 'always', label: t.always }, { value: 'off', label: t.never }]} /></SettingRow>
              <SettingRow label={t.log} hint={t.logHint}><Select<LogLevel> label={t.log} value={cfg['log-level']} onChange={(v) => void setConfig({ 'log-level': v })} options={(['debug', 'info', 'warning', 'error', 'silent'] as const).map((v) => ({ value: v, label: v }))} /></SettingRow></>}
          </Card>
          {write && <TryConfig />}
        </div>
        <div className="cfg-col">
          <Card title={t.tun} id="tun">
            <Toggle cfg={cfg} path="tun.enable" label={t.tunOn} before={async (v) => v || confirm({ title: t.tunOff, body: t.tunOffBody, confirmLabel: t.disable, danger: true })} />
            {write && tun.enable && <SettingRow label={t.stack}><Select label={t.stack} value={tun.stack} onChange={(v) => void setConfig({ 'tun.stack': v })} options={stacks.map((v) => ({ value: v, label: v }))} /></SettingRow>}
            {tun.enable && <KeyValues items={[[t.device, <span className="mono" key="d">{tun.device}</span>], [t.autoRoute, tun['auto-route'] ? t.auto : t.manual], ['MTU', tun.mtu], [t.hijack, tun['dns-hijack']?.length ? <span className="mono" key="h">{tun['dns-hijack'].join(', ')}</span> : c.none]]} />}
          </Card>
          <Ports cfg={cfg} />
          {write && <Care />}
        </div>
      </div>
    </>
  );
}
