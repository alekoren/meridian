import { Check, Download, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { glide } from '@/app/hooks';
import { useParam } from '@/app/router';
import type { Backend } from '@/api/client';
import { BackendForm, errorText } from '@/features/setup';
import { common, defineMessages, useM } from '@/i18n';
import { compareIp } from '@/lib/domain';
import { ago, downloadFile } from '@/lib/format';
import { clearHistory } from '@/stores/history';
import { connect, removeBackend, useSession } from '@/stores/session';
import { MAX_TESTS, type Settings, useSettings } from '@/stores/settings';
import { syncNow, useSync } from '@/stores/sync';
import { Badge, Button, Card, cx, IconButton, KeyValues, PageHeader, Segmented, SettingRow, Sheet, Switch, TextField } from '@/ui';
import { confirm, toast } from '@/ui/toast';
import './settings.css';

const m = defineMessages({
  title: ['Настройки', 'Settings'],
  cores: ['Подключения', 'Connections'], add: ['Добавить ядро', 'Add a core'], editCore: ['Изменить подключение', 'Edit connection'], active: ['сейчас', 'current'], use: ['Переключиться', 'Switch'], noSecret: ['без секрета', 'no secret'], delCore: [(n: string) => `Удалить «${n}»?`, (n: string) => `Delete “${n}”?`], delCoreBody: [(sync: boolean) => `Адрес и секрет сотрутся из этого браузера. Историю трафика этого подключения открыть будет нельзя, даже если добавить его снова.${sync ? '' : ' Имена устройств и избранное тоже пропадут.'} Само ядро не изменится.`, (sync: boolean) => `The address and secret will be erased from this browser. This connection’s traffic history can no longer be opened, even if you add it again.${sync ? '' : ' Device names and favourites will be lost too.'} The core itself is not affected.`],
  coresHint: ['Адрес и секрет хранятся в этом браузере и не попадают в экспорт и синхронизацию.', 'Address and secret stay in this browser and are never exported or synced.'],
  look: ['Внешний вид', 'Appearance'], theme: ['Тема', 'Theme'], sys: ['Как в системе', 'System'], light: ['Светлая', 'Light'], dark: ['Тёмная', 'Dark'], oled: ['Чёрный фон', 'Black background'], oledHint: ['Для OLED-экранов, работает в тёмной теме.', 'For OLED screens, used by the dark theme.'], accent: ['Цвет выделения', 'Accent colour'], lang: ['Язык', 'Language'], motion: ['Анимация', 'Animation'],
  ink: ['Чернила', 'Ink'], pine: ['Хвоя', 'Pine'], rust: ['Ржавчина', 'Rust'], plum: ['Слива', 'Plum'], graphite: ['Графит', 'Graphite'],
  devices: ['Имена устройств', 'Device names'], devicesHint: ['Ядро знает только адреса. Чтобы имя не «переехало» на другое устройство, закрепите адреса в DHCP роутера. Одно имя у нескольких адресов объединяет их в одно устройство.', 'The core knows only addresses. Reserve them in the router’s DHCP so a name does not move to another device. The same name on several addresses makes them one device.'], ip: ['Адрес', 'Address'], name: ['Имя', 'Name'], addName: ['Добавить имя', 'Add a name'], badIp: ['Нужен IPv4 или IPv6 адрес', 'An IPv4 or IPv6 address is needed'],
  tests: ['Проверка узлов', 'Node tests'], url: ['Адрес проверки', 'Test address'], urlHint: ['Для групп со своим адресом используется он.', 'Groups with their own address use that instead.'], badUrl: ['Адрес должен начинаться с http:// или https://', 'Must start with http:// or https://'], timeout: ['Ждать ответа', 'Wait for a reply'], par: ['Проверять одновременно', 'Test at once'], parHint: ['На слабом роутере уменьшите: проверка сотен узлов нагружает процессор. Больше 5 нельзя: браузер задержит ваши собственные действия.', 'Lower it on a weak router: testing hundreds of nodes loads the CPU. No more than 5, or the browser delays your own actions.'], good: ['Быстро, до', 'Fast, up to'], fair: ['Нормально, до', 'Fair, up to'], ms: ['мс', 'ms'], s: ['с', 's'],
  behave: ['Поведение', 'Behaviour'], close: ['Закрывать старые соединения при смене узла', 'Close old connections after switching'], closeHint: ['Иначе уже открытые соединения доживут на прежнем узле.', 'Otherwise open connections stay on the previous node.'], hidden: ['Показывать скрытые группы', 'Show hidden groups'], pause: ['Засыпать в фоне', 'Sleep in background'], pauseHint: ['Через минуту после сворачивания вкладки поток данных остановится. Бережёт батарею, но в истории появится пропуск.', 'A minute after the tab is hidden, streaming stops. Saves battery but leaves a gap in history.'], closed: ['Помнить закрытых соединений', 'Closed connections to keep'], logs: ['Строк журнала', 'Log lines to keep'],
  hist: ['История трафика', 'Traffic history'], rec: ['Записывать историю', 'Record history'], recHint: ['Пишется в этот браузер и только пока открыта хотя бы одна вкладка панели.', 'Stored in this browser, and only while at least one panel tab is open.'], keep: ['Хранить', 'Keep for'], days: ['дней', 'days'], wipe: ['Стереть историю', 'Erase history'], wipeAsk: ['Стереть историю трафика?', 'Erase traffic history?'], wipeBody: ['Записи о текущем ядре в этом браузере исчезнут без возможности восстановления. Записи о других ядрах останутся.', 'Records about the current core in this browser will be gone for good. Records about other cores stay.'], wiped: ['История стёрта', 'History erased'], wipeFail: ['Браузер не дал стереть историю', 'The browser did not let the history be erased'],
  safety: ['Безопасность', 'Safety'], view: ['Только просмотр', 'View only'], viewHint: ['Прячет всё, что меняет ядро. Защищает от случайных нажатий, но не заменяет секрет: кто знает секрет, может управлять ядром.', 'Hides everything that changes the core. Protects from stray taps but does not replace the secret: whoever knows it can control the core.'],
  sync: ['Общие настройки', 'Shared settings'], syncOn: ['Делиться между браузерами', 'Share between browsers'], syncHint: ['Имена устройств, избранное, параметры проверки и виджеты хранятся в самом ядре. Секреты, тема и язык остаются здесь.', 'Device names, favourites, test settings and widgets are kept in the core itself. Secrets, theme and language stay here.'], sOk: [(a: string) => `Сверено ${a}`, (a: string) => `Checked ${a}`], sBusy: ['Сверяю', 'Checking'], sErr: ['Не удалось. Настройки сохранены в этом браузере.', 'Failed. Settings are saved in this browser.'], sNo: ['Эта версия ядра не умеет хранить настройки. Нужна 1.19.24 или новее.', 'This core cannot store settings. Version 1.19.24 or newer is needed.'], now: ['Сверить', 'Check now'],
  data: ['Перенос', 'Transfer'], exp: ['Сохранить в файл', 'Save to file'], imp: ['Загрузить из файла', 'Load from file'], impOk: ['Настройки загружены', 'Settings loaded'], impPart: ['Загружено. Включён режим «Только просмотр», поэтому общие имена, избранное и параметры проверки не изменены.', 'Loaded. View only is on, so shared names, favourites and test settings were not changed.'], impBad: ['Это не файл настроек Meridian', 'This is not a Meridian settings file'], resetAll: ['Сбросить всё', 'Reset everything'], resetAsk: ['Сбросить настройки?', 'Reset settings?'], resetBody: ['Имена устройств, избранное, параметры проверки и вид и поведение панели вернутся к исходным. Подключения, история и срок её хранения останутся.', 'Device names, favourites, test settings, appearance and behaviour return to defaults. Connections, history and how long it is kept stay.'],
  resetShared: ['Имена устройств, избранное, параметры проверки и вид и поведение панели вернутся к исходным. Имена, избранное и параметры проверки сбросятся и в других браузерах. Подключения, история и срок её хранения останутся.', 'Device names, favourites, test settings, appearance and behaviour return to defaults. Names, favourites and test settings are also reset in other browsers. Connections, history and how long it is kept stay.'],
  resetView: ['К исходному вернутся только вид и поведение панели в этом браузере. Общие имена, избранное и параметры проверки, подключения и история останутся.', 'Only the appearance and behaviour in this browser return to defaults. Shared names, favourites and test settings, connections and history stay.'],
  about: ['О панели', 'About'], ver: ['Версия панели', 'Panel version'], core: ['Версия ядра', 'Core version'], keys: ['Клавиши', 'Keyboard'], keysText: ['Ctrl K поиск и команды · / фильтр · 1–9 разделы · Esc закрыть', 'Ctrl K search and commands · / filter · 1–9 sections · Esc close'], lic: ['Лицензия', 'Licence'], licText: ['MIT. Шрифты Onest и JetBrains Mono (OFL 1.1), флаги Twemoji (CC BY 4.0).', 'MIT. Fonts Onest and JetBrains Mono (OFL 1.1), Twemoji flags (CC BY 4.0).'], net: ['Внешние запросы', 'External requests'], netText: ['Панель сама обращается только к вашему ядру. Проверка внешнего IP выполняется лишь по кнопке.', 'The panel itself contacts only your core. The external IP check runs only when you press its button.'],
});
const INKS: Record<Settings['accent'], [string, string]> = { ink: ['#1f57a8', '#86b6f5'], pine: ['#0f6b63', '#6cc9bd'], rust: ['#a3441b', '#f0a37c'], plum: ['#86386b', '#e2a0c9'], graphite: ['#35393a', '#d3d9da'] };
const URLS = ['https://www.gstatic.com/generate_204', 'https://cp.cloudflare.com/generate_204', 'http://www.gstatic.com/generate_204'];

/** Number input that commits on blur or Enter, so half-typed values are never applied. */
function Num({ k, label, hint, unit, scale = 1, min, max }: { k: 'testTimeout' | 'testConcurrency' | 'latencyGood' | 'latencyFair' | 'closedLimit' | 'logLimit' | 'historyDays'; label: string; hint?: string; unit?: string; scale?: number; min: number; max: number }) {
  const v = useSettings((s) => s[k]); const set = useSettings((s) => s.set); const [text, setText] = useState(String(v / scale));
  useEffect(() => setText(String(v / scale)), [v, scale]);
  const commit = () => { const n = Number(text.replace(',', '.')); if (!text.trim() || !Number.isFinite(n)) { setText(String(v / scale)); return; } const c = Math.min(max, Math.max(min, n)); setText(String(c)); set({ [k]: Math.round(c * scale) }); };
  return <SettingRow label={label} hint={hint}><span className="set-num"><span className="field"><input className="num" inputMode="decimal" aria-label={label} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></span>{unit && <span className="muted">{unit}</span>}</span></SettingRow>;
}
function Bool({ k, label, hint }: { k: 'oled' | 'motion' | 'closeOnSwitch' | 'showHiddenGroups' | 'pauseHidden' | 'recordHistory' | 'viewOnly' | 'sync'; label: string; hint?: string }) {
  const v = useSettings((s) => s[k]); const set = useSettings((s) => s.set);
  return <SettingRow label={label} hint={hint}><Switch label={label} checked={v} onChange={(x) => set({ [k]: x })} /></SettingRow>;
}
function Cores() {
  const t = useM(m); const c = useM(common); const e = useM(errorText); const { backends, activeId, status, error } = useSession(); const [edit, setEdit] = useState<Backend | 'new' | null>(null);
  return (
    <Card id="cores" title={t.cores} actions={!__DEMO__ && <Button icon={Plus} onClick={() => setEdit('new')}>{t.add}</Button>}>
      <ul className="set-list">{backends.map((b) => { const on = b.id === activeId; return (
        <li key={b.id}><div className="grow"><div className="row"><b className="truncate">{b.name}</b>{on && <Badge tone="accent">{t.active}</Badge>}{!b.secret && !b.demo && <Badge tone="fair">{t.noSecret}</Badge>}</div><div className="mono muted wrap-any">{b.url}</div>{on && status !== 'online' && error && <p className="form-error">{e[error.kind]}</p>}</div>
          {!on && <Button onClick={() => void connect(b.id)}>{t.use}</Button>}{!b.demo && <><IconButton icon={Pencil} label={`${t.editCore}: ${b.name}`} onClick={() => setEdit(b)} /><IconButton icon={Trash2} label={`${c.remove}: ${b.name}`} onClick={async () => { if (await confirm({ title: t.delCore(b.name), body: t.delCoreBody(useSettings.getState().sync), confirmLabel: c.remove, danger: true })) removeBackend(b.id); }} /></>}</li>); })}</ul>
      <p className="form-hint">{t.coresHint}</p>
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? t.add : t.editCore}>{edit && <BackendForm initial={edit === 'new' ? {} : edit} onDone={(id) => { setEdit(null); void connect(id); }} />}</Sheet>
    </Card>
  );
}
function Look() {
  const t = useM(m); const s = useSettings();
  return (
    <Card id="look" title={t.look}>
      <SettingRow label={t.theme}><Segmented label={t.theme} value={s.theme} onChange={(theme) => s.set({ theme })} options={[{ value: 'system', label: t.sys }, { value: 'light', label: t.light }, { value: 'dark', label: t.dark }]} /></SettingRow>
      <SettingRow label={t.accent}><div className="set-inks setting-stack" role="radiogroup" aria-label={t.accent}>{(Object.keys(INKS) as Settings['accent'][]).map((k) => <button key={k} type="button" role="radio" aria-checked={s.accent === k} aria-label={t[k]} title={t[k]} className={cx(s.accent === k && 'is-on')} style={{ '--ink-l': INKS[k][0], '--ink-d': INKS[k][1] } as React.CSSProperties} onClick={() => s.set({ accent: k })}><i>{s.accent === k && <Check size={15} strokeWidth={3} />}</i></button>)}</div></SettingRow>
      <Bool k="oled" label={t.oled} hint={t.oledHint} />
      <Bool k="motion" label={t.motion} />
      <SettingRow label={t.lang}><Segmented label={t.lang} value={s.lang} onChange={(lang) => s.set({ lang })} options={[{ value: 'ru', label: 'Русский' }, { value: 'en', label: 'English' }]} /></SettingRow>
    </Card>
  );
}
function Devices() {
  const t = useM(m); const c = useM(common); const names = useSettings((s) => s.deviceNames); const setName = useSettings((s) => s.setDeviceName); const [ip, setIp] = useState(''); const [name, setN] = useState(''); const [bad, setBad] = useState(false);
  const list = useMemo(() => Object.entries(names).sort((a, b) => a[1].localeCompare(b[1]) || compareIp(a[0], b[0])), [names]);
  const add = (e: React.FormEvent) => { e.preventDefault(); const k = ip.trim().toLowerCase(); if (!/^(\d{1,3}(\.\d{1,3}){3}|[\da-f:]*:[\da-f:.]*)$/.test(k)) { setBad(true); return; } if (!name.trim()) return; setName(k, name); setIp(''); setN(''); setBad(false); };
  return (
    <Card id="devices" title={t.devices}>
      <p className="form-hint">{t.devicesHint}</p>
      {list.length > 0 && <ul className="set-list set-devices">{list.map(([k, v]) => <li key={k}><span className="field grow"><input aria-label={`${t.name}: ${k}`} defaultValue={v} key={v} onBlur={(e) => { const x = e.target.value.trim(); if (x && x !== v) setName(k, x); else e.target.value = v; }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></span><span className="mono muted truncate" title={k}>{k}</span><IconButton icon={Trash2} label={`${c.remove}: ${v}`} onClick={() => setName(k, '')} /></li>)}</ul>}
      <form className="set-add" onSubmit={add}><TextField label={t.ip} value={ip} error={bad ? t.badIp : undefined} onChange={(e) => { setIp(e.target.value); setBad(false); }} placeholder="192.168.1.20" autoCapitalize="off" spellCheck={false} autoComplete="off" /><TextField label={t.name} value={name} onChange={(e) => setN(e.target.value)} autoComplete="off" /><Button type="submit" disabled={!ip.trim() || !name.trim()}>{t.addName}</Button></form>
    </Card>
  );
}
function Tests() {
  const t = useM(m); const url = useSettings((s) => s.testUrl); const set = useSettings((s) => s.set); const [v, setV] = useState(url); const [bad, setBad] = useState(false);
  useEffect(() => setV(url), [url]);
  const commit = () => { const x = v.trim(); if (/^https?:\/\/[^\s/]+/.test(x)) { setBad(false); set({ testUrl: x }); } else setBad(true); };
  return (
    <Card id="tests" title={t.tests}>
      <TextField label={t.url} hint={t.urlHint} error={bad ? t.badUrl : undefined} value={v} list="test-urls" inputMode="url" autoCapitalize="off" spellCheck={false} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} /><datalist id="test-urls">{URLS.map((u) => <option key={u} value={u} />)}</datalist>
      <Num k="testTimeout" label={t.timeout} unit={t.s} scale={1000} min={0.5} max={30} /><Num k="testConcurrency" label={t.par} hint={t.parHint} min={1} max={MAX_TESTS} />
      <Num k="latencyGood" label={t.good} unit={t.ms} min={10} max={5000} /><Num k="latencyFair" label={t.fair} unit={t.ms} min={20} max={10000} />
    </Card>
  );
}
function SyncCard() {
  const t = useM(m); const { state, at } = useSync(); const on = useSettings((s) => s.sync);
  const text = !on ? '' : state === 'busy' ? t.sBusy : state === 'ok' ? t.sOk(ago(at)) : state === 'error' ? t.sErr : state === 'unsupported' ? t.sNo : '';
  return <Card id="sync" title={t.sync}><Bool k="sync" label={t.syncOn} hint={t.syncHint} />{on && <div className="row set-sync"><span className={cx('grow', state === 'error' || state === 'unsupported' ? 'form-error' : 'form-hint')} role="status">{text}</span>{state !== 'unsupported' && <Button variant="ghost" busy={state === 'busy'} onClick={() => void syncNow()}>{t.now}</Button>}</div>}</Card>;
}
function Transfer() {
  const t = useM(m); const c = useM(common); const file = useRef<HTMLInputElement>(null); const s = useSettings.getState();
  const load = async (f: File | undefined) => { if (!f) return; try { const text = await f.text(); const j = JSON.parse(text) as { app?: string }; if (j.app !== 'meridian') throw new Error(); const part = s.importSettings(text); toast(part ? t.impPart : t.impOk, 'good'); } catch { toast(t.impBad, 'bad'); } };
  return <Card id="data" title={t.data}><div className="set-actions"><Button icon={Download} onClick={() => downloadFile('meridian-settings.json', s.exportSettings(), 'application/json')}>{t.exp}</Button><Button icon={Upload} onClick={() => file.current?.click()}>{t.imp}</Button><Button variant="danger" onClick={async () => { if (await confirm({ title: t.resetAsk, body: !useSettings.getState().sync ? t.resetBody : useSettings.getState().viewOnly ? t.resetView : t.resetShared, confirmLabel: c.reset, danger: true })) s.resetSettings(); }}>{t.resetAll}</Button></div><input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} /></Card>;
}
export default function SettingsPage() {
  const t = useM(m); const [section] = useParam('section'); const version = useSession((s) => s.version);
  const nav: [string, string][] = [['cores', t.cores], ['look', t.look], ['devices', t.devices], ['tests', t.tests], ['behave', t.behave], ['history', t.hist], ['safety', t.safety], ['sync', t.sync], ['data', t.data], ['about', t.about]];
  const go = (id: string, smooth = true) => document.getElementById(id)?.scrollIntoView({ behavior: smooth ? glide() : 'auto', block: 'start' });
  useEffect(() => { if (section) requestAnimationFrame(() => go(section, false)); }, [section]);
  return (
    <>
      <PageHeader title={t.title} />
      <div className="set-page">
        <nav className="set-nav" aria-label={t.title}>{nav.map(([id, label]) => <button key={id} type="button" onClick={() => go(id)}>{label}</button>)}</nav>
        <div className="set-body">
          <Cores /><Look /><Devices /><Tests />
          <Card id="behave" title={t.behave}><Bool k="closeOnSwitch" label={t.close} hint={t.closeHint} /><Bool k="showHiddenGroups" label={t.hidden} /><Bool k="pauseHidden" label={t.pause} hint={t.pauseHint} /><Num k="closedLimit" label={t.closed} min={0} max={5000} /><Num k="logLimit" label={t.logs} min={100} max={20000} /></Card>
          <Card id="history" title={t.hist}><Bool k="recordHistory" label={t.rec} hint={t.recHint} /><Num k="historyDays" label={t.keep} unit={t.days} min={1} max={365} /><div className="set-actions" style={{ marginTop: 12 }}><Button variant="danger" onClick={async () => { if (await confirm({ title: t.wipeAsk, body: t.wipeBody, confirmLabel: t.wipe, danger: true })) { try { await clearHistory(); toast(t.wiped, 'good'); } catch { toast(t.wipeFail, 'bad'); } } }}>{t.wipe}</Button></div></Card>
          <Card id="safety" title={t.safety}><Bool k="viewOnly" label={t.view} hint={t.viewHint} /></Card>
          <SyncCard /><Transfer />
          <Card id="about" title={t.about}><KeyValues items={[[t.ver, __APP_VERSION__], [t.core, version], [t.keys, t.keysText], [t.net, t.netText], [t.lic, t.licText]]} /></Card>
        </div>
      </div>
    </>
  );
}
