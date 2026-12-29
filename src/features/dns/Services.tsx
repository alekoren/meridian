import { Play, Plus, Square, X, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '@/api/client';
import { useCanWrite } from '@/app/hooks';
import { useM } from '@/i18n';
import { int } from '@/lib/format';
import { canTest, chainOf, isGroup, loadProxies, memberKeys, splitKey, testUrlOf, useProxies } from '@/stores/proxies';
import { useSession } from '@/stores/session';
import { useSettings, useUi } from '@/stores/settings';
import { Button, Dot, IconButton, Select, Spinner, TextField } from '@/ui';
import { parseTarget } from './explain';
import { m } from './words';

interface Service { name: string; url: string; own?: boolean }
const BASE: Service[] = [
  { name: 'ChatGPT', url: 'https://chatgpt.com/' }, { name: 'Claude', url: 'https://claude.ai/' }, { name: 'Gemini', url: 'https://gemini.google.com/' }, { name: 'YouTube', url: 'https://www.youtube.com/' }, { name: 'Telegram', url: 'https://web.telegram.org/' },
  { name: 'Discord', url: 'https://discord.com/' }, { name: 'Netflix', url: 'https://www.netflix.com/' }, { name: 'GitHub', url: 'https://github.com/' }, { name: 'DeepSeek', url: 'https://chat.deepseek.com/' },
];
type Res = { state: 'wait' } | { state: 'ok'; ms: number } | { state: 'bad' } | { state: 'err'; text: string };
const NONE: string[] = [];

export function ServicesTab() {
  const t = useM(m); const write = useCanWrite(); const { nodes, index, groups, map } = useProxies(); const timeout = Math.max(5000, useSettings((s) => s.testTimeout));
  const [own, setOwn] = useUi<string[]>('diagnostics.services', NONE); const [group, setGroup] = useUi('diagnostics.via', ''); const [node, setNode] = useState(''); const [add, setAdd] = useState(''); const [addErr, setAddErr] = useState('');
  const [res, setRes] = useState<Record<string, Res>>({}); const [busy, setBusy] = useState(false); const ctl = useRef<AbortController | null>(null);
  const list = useMemo<Service[]>(() => [...BASE, ...own.map((url) => ({ name: url.replace(/^https?:\/\//, '').replace(/\/$/, ''), url, own: true }))], [own]);
  const names = groups.filter((g) => g !== 'GLOBAL'); const via = names.includes(group) || group === 'DIRECT' ? group : names[0] ?? 'DIRECT'; const g = nodes[via];
  const members = useMemo(() => (isGroup(g) ? memberKeys(g, index).filter((k) => canTest(splitKey(k).name)) : []), [g, index]); const key = members.includes(node) ? node : '';
  useEffect(() => { setRes({}); ctl.current?.abort(); }, [via, key]);
  useEffect(() => () => ctl.current?.abort(), []);

  const run = async (targets: Service[]) => {
    ctl.current?.abort(); const ac = new AbortController(); ctl.current = ac; setBusy(true); const epoch = useSession.getState().epoch;
    const { provider, name } = splitKey(key || via); const isG = isGroup(nodes[key || via]);
    const ask = (url: string) => (provider && !isG ? api.providerNodeDelay(provider, name, url, timeout, ac.signal) : api.delay(name, url, timeout, ac.signal));
    setRes((r) => ({ ...r, ...Object.fromEntries(targets.map((s) => [s.url, { state: 'wait' } as Res])) }));
    let i = 0; let bad = false; const put = (url: string, x: Res) => { if (ctl.current === ac && !ac.signal.aborted) setRes((r) => ({ ...r, [url]: x })); };
    const work = async () => { while (i < targets.length && !ac.signal.aborted) { const s = targets[i++]!; try { const { delay } = await ask(s.url); put(s.url, delay > 0 ? { state: 'ok', ms: delay } : { state: 'bad' }); if (!(delay > 0)) bad = true; } catch (e) {
      if (e instanceof ApiError && e.kind === 'aborted') continue;
      // 503 and 504 are the core saying "no answer"; anything else means the check itself did not happen.
      if (e instanceof ApiError && (e.status === 503 || e.status === 504)) { bad = true; put(s.url, { state: 'bad' }); } else put(s.url, { state: 'err', text: e instanceof Error ? e.message : String(e) });
    } } };
    await Promise.all([work(), work(), work()]);
    // One silent service makes the core treat the whole node as dead: measure it again with its usual address.
    const stopped = ac.signal.aborted; if (epoch !== useSession.getState().epoch) { if (ctl.current === ac) setBusy(false); return; }
    if (bad || stopped) { const again = new AbortController(); try { const url = testUrlOf(g); await (provider && !isG ? api.providerNodeDelay(provider, name, url, timeout, again.signal) : api.delay(name, url, timeout, again.signal)); } catch { /* the node really is silent */ } }
    if (epoch === useSession.getState().epoch) await loadProxies();
    if (ctl.current === ac) setBusy(false);
  };
  const stop = () => { ctl.current?.abort(); setRes((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v.state !== 'wait'))); setBusy(false); };
  const submit = () => {
    const v = add.trim(); const ok = parseTarget(v); if (!ok) { setAddErr(t.badAddress); return; }
    const url = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`).href; if (list.some((s) => s.url === url)) { setAddErr(t.svcDup); return; }
    setOwn([...own, url]); setAdd(''); setAddErr('');
  };
  const done = list.map((s) => res[s.url]).filter((r) => r && r.state !== 'wait'); const leaf = chainOf(map, via).at(-1)!;
  return (
    <>
      <div className="dgn-form">
        <div className="form-field"><span className="dgn-label">{t.svcVia}</span><Select label={t.svcVia} value={via} onChange={(v) => { setGroup(v); setNode(''); }} options={[...names.map((n) => ({ value: n, label: n })), { value: 'DIRECT', label: t.direct }]} /></div>
        {members.length > 0 && <div className="form-field"><span className="dgn-label">{t.svcNode}</span><Select label={t.svcNode} value={key} onChange={setNode} options={[{ value: '', label: leaf === via ? t.svcCurrentAny : t.svcCurrent(leaf) }, ...members.map((k) => { const s = splitKey(k); return { value: k, label: s.name === 'DIRECT' ? t.direct : (index[s.name]?.length ?? 0) > 1 ? `${s.name} (${s.provider || 'config'})` : s.name }; })]} /></div>}
        {write && (busy ? <Button icon={Square} onClick={stop}>{t.svcStop}</Button> : <Button variant="primary" icon={Play} onClick={() => void run(list)}>{t.svcRun}</Button>)}
        {done.length === list.length && <span className="muted num" role="status">{t.svcDone(done.filter((r) => r!.state === 'ok').length, list.length)}</span>}
      </div>
      <p className="form-hint dgn-below">{write ? t.svcNote : t.viewOnly}</p>
      <ul className="dgn-list dgn-svcs">{list.map((s) => { const r = res[s.url]; return (
        <li key={s.url}>
          <div className="grow"><b className="wrap-any">{s.name}</b><p className={r?.state === 'bad' || r?.state === 'err' ? 'is-bad num' : 'muted num'} aria-live="polite">{r?.state === 'wait' ? <Spinner size={12} /> : <Dot tone={r?.state === 'ok' ? 'good' : r?.state === 'bad' ? 'down' : r ? 'poor' : 'idle'} />} {!r ? t.svcIdle : r.state === 'wait' ? t.svcWait : r.state === 'ok' ? t.svcOk(int(r.ms)) : r.state === 'bad' ? t.svcBad : t.svcErr(r.text)}</p></div>
          {s.own && <IconButton icon={X} label={t.svcRemove(s.name)} onClick={() => setOwn(own.filter((u) => u !== s.url))} />}
          {write && <IconButton icon={RefreshCw} label={t.svcOne(s.name)} disabled={busy} onClick={() => void run([s])} />}
        </li>); })}</ul>
      <form className="dgn-form dgn-add" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <TextField className="dgn-wide" label={t.svcAdd} placeholder="https://example.com" value={add} onChange={(e) => { setAdd(e.target.value); setAddErr(''); }} error={addErr || undefined} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} /><Button type="submit" icon={Plus} disabled={!add.trim()}>{t.svcAddBtn}</Button>
      </form>
    </>
  );
}
