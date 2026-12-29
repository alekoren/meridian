import { Eye, EyeOff, PlugZap, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError, type Backend, type ErrorKind, isMixedContent } from '@/api/client';
import { common, defineMessages, useM } from '@/i18n';
import { connect, normalizeUrl, probe, removeBackend, saveBackend, useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';
import { Button, IconButton, Segmented, Spinner, TextField } from '@/ui';
import { confirm } from '@/ui/toast';
import './setup.css';

const m = defineMessages({
  title: ['Подключение к ядру', 'Connect to the core'], lead: ['Адрес внешнего контроллера Mihomo и его секрет. Всё хранится только в этом браузере.', 'Address and secret of the Mihomo external controller. Stored only in this browser.'],
  url: ['Адрес', 'Address'], urlHint: ['external-controller из конфига, обычно порт 9090', 'external-controller from the config, usually port 9090'], secret: ['Секрет', 'Secret'], secretHint: ['Поле secret из конфига. Пусто, если не задан.', 'The secret field of the config. Leave empty if not set.'],
  name: ['Название', 'Name'], namePh: ['Например, Дом', 'For example, Home'], go: ['Подключиться', 'Connect'], show: ['Показать секрет', 'Show secret'], hide: ['Скрыть секрет', 'Hide secret'], saved: ['Сохранённые', 'Saved'], del: ['Удалить', 'Delete'], delAsk: [(n: string) => `Удалить «${n}»?`, (n: string) => `Delete “${n}”?`], delBody: [(sync: boolean) => `Адрес и секрет сотрутся из этого браузера. Историю трафика этого подключения открыть будет нельзя, даже если добавить его снова.${sync ? '' : ' Имена устройств и избранное тоже пропадут.'} Само ядро не изменится.`, (sync: boolean) => `The address and secret will be erased from this browser. This connection’s traffic history can no longer be opened, even if you add it again.${sync ? '' : ' Device names and favourites will be lost too.'} The core itself is not affected.`], edit: ['Изменить', 'Edit'], connecting: ['Подключаюсь к', 'Connecting to'], other: ['Другое ядро', 'Another core'],
  badUrl: ['Не похоже на адрес. Пример: 192.168.1.1:9090', 'This does not look like an address. Example: 192.168.1.1:9090'],
  noSecret: ['Если в конфиге нет secret, управлять ядром сможет любой сайт, открытый в вашей сети. Лучше его задать.', 'If the config has no secret, any website opened in your network could control the core. Better set one.'],
});
export const errorText = defineMessages({
  unauthorized: ['Ядро ответило, но секрет не подошёл. Проверьте поле secret в конфиге.', 'The core answered but rejected the secret. Check the secret field in the config.'],
  network: ['Нет ответа. Проверьте адрес и порт, запущено ли ядро, и разрешён ли этот сайт в external-controller-cors.', 'No response. Check the address and port, that the core is running, and that this origin is allowed in external-controller-cors.'],
  mixed: ['Панель открыта по HTTPS, а ядро доступно по HTTP: браузер блокирует такие запросы. Откройте панель с самого роутера: http://адрес:порт/ui/', 'The panel is on HTTPS while the core is on HTTP, and browsers block that. Open the panel from the router itself: http://address:port/ui/'],
  timeout: ['Ядро не ответило за 6 секунд. Возможно, роутер перегружен или адрес неверный.', 'No answer within 6 seconds. The router may be overloaded or the address is wrong.'],
  http: ['По этому адресу отвечает не Mihomo.', 'This address does not answer like Mihomo.'], unsupported: ['По этому адресу отвечает не Mihomo.', 'This address does not answer like Mihomo.'], aborted: ['Подключение прервано.', 'Connection was cancelled.'],
} satisfies Record<ErrorKind, readonly [string, string]>);

/** Add/edit form, reused by Settings. */
export function BackendForm({ initial, onDone }: { initial?: Partial<Backend>; onDone: (id: string) => void }) {
  const t = useM(m); const e = useM(errorText);
  const [url, setUrl] = useState(initial?.url ?? (/^https?:$/.test(location.protocol) && !initial ? location.origin : '')); const [secret, setSecret] = useState(initial?.secret ?? ''); const [name, setName] = useState(initial?.name ?? '');
  const [seen, setSeen] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState<{ field: 'url' | 'secret'; text: string } | null>(null);
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault(); if (busy) return;
    let clean: string; try { clean = normalizeUrl(url); } catch { setErr({ field: 'url', text: t.badUrl }); return; }
    if (isMixedContent(clean)) { setErr({ field: 'url', text: e.mixed }); return; }
    setBusy(true); setErr(null); const key = secret.trimEnd();
    try { await probe({ url: clean, secret: key }); if (alive.current) onDone(saveBackend({ id: initial?.id, name: name.trim() || new URL(clean).host, url: clean, secret: key })); }
    catch (x) { const k = x instanceof ApiError ? x.kind : 'network'; setErr({ field: k === 'unauthorized' ? 'secret' : 'url', text: e[k] }); setBusy(false); }
  };
  return (
    <form className="setup-form" onSubmit={submit} noValidate>
      <TextField label={t.url} hint={t.urlHint} error={err?.field === 'url' ? err.text : undefined} value={url} onChange={(x) => setUrl(x.target.value)} placeholder="192.168.1.1:9090" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="url" />
      <TextField label={t.secret} hint={t.secretHint} error={err?.field === 'secret' ? err.text : undefined} value={secret} onChange={(x) => setSecret(x.target.value)} type={seen ? 'text' : 'password'} autoComplete="current-password" autoCapitalize="off" spellCheck={false} trailing={<IconButton icon={seen ? EyeOff : Eye} label={seen ? t.hide : t.show} onClick={() => setSeen(!seen)} />} />
      <TextField label={t.name} value={name} onChange={(x) => setName(x.target.value)} placeholder={t.namePh} autoComplete="off" />
      <Button variant="primary" type="submit" busy={busy} block>{t.go}</Button>
    </form>
  );
}
export default function Setup() {
  const t = useM(m); const c = useM(common); const e = useM(errorText); const { backends, status, error, activeId } = useSession(); const { lang, set } = useSettings(); const [edit, setEdit] = useState<Backend | null>(null);
  const cur = backends.find((b) => b.id === activeId); const [form, setForm] = useState(false);
  const showForm = !backends.length || form || !!edit; const close = () => { setForm(false); setEdit(null); };
  return (
    <main className="setup">
      <div className="setup-in">
        <div className="row" style={{ justifyContent: 'space-between' }}><b className="setup-brand">Meridian</b><Segmented label="Language" value={lang} onChange={(v) => set({ lang: v })} options={[{ value: 'ru', label: 'RU' }, { value: 'en', label: 'EN' }]} /></div>
        <div className="col"><h1>{t.title}</h1><p className="muted">{t.lead}</p></div>
        {cur && status === 'connecting' && <p className="row"><Spinner /> {t.connecting} {cur.name}</p>}
        {cur && status === 'failed' && error && <p className="setup-err" role="alert"><PlugZap size={18} /><span><b>{cur.name}</b><br />{e[error.kind]}</span></p>}
        {backends.length > 0 && !showForm && <section className="col"><h2>{t.saved}</h2><ul className="setup-list">{backends.map((b) => <li key={b.id} className="row"><button type="button" className="grow" onClick={() => void connect(b.id)}><b>{b.name}</b><small className="mono muted truncate">{b.url}</small></button><Button variant="ghost" onClick={() => setEdit(b)}>{t.edit}</Button><IconButton icon={Trash2} label={`${t.del}: ${b.name}`} onClick={async () => { if (await confirm({ title: t.delAsk(b.name), body: t.delBody(useSettings.getState().sync), confirmLabel: t.del, danger: true })) removeBackend(b.id); }} /></li>)}</ul><Button onClick={() => setForm(true)}>{t.other}</Button></section>}
        {showForm && <BackendForm key={edit?.id ?? 'new'} initial={edit ?? undefined} onDone={(id) => { close(); void connect(id); }} />}
        {showForm && backends.length > 0 && <Button variant="ghost" onClick={close}>{c.cancel}</Button>}
        {showForm && <p className="form-hint">{t.noSecret}</p>}
      </div>
    </main>
  );
}
