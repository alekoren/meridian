import { CircleCheck, Eraser, ListX } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { useDeviceName, useFilter } from '@/app/hooks';
import { href } from '@/app/router';
import { common, useM } from '@/i18n';
import { ago, dateTime } from '@/lib/format';
import type { Failure } from '@/stores/logParse';
import { clearFailures, useFailures, useLogs } from '@/stores/logs';
import { useProxies } from '@/stores/proxies';
import { Button, Empty, IconButton, SearchField, Segmented } from '@/ui';
import { VirtualList } from '@/ui/VirtualList';
import { causeMsgs, m } from './words';

const devs = (f: Failure) => Object.entries(f.devices).sort((a, b) => b[1] - a[1]).map(([d]) => (/^127\.|^::1$/.test(d) ? '' : d));
const Row = memo(function Row({ f }: { f: Failure }) {
  const t = useM(m); const causes = useM(causeMsgs); const name = useDeviceName(); const [raw, setRaw] = useState(false); const d = devs(f); const names = [...new Set(d.map(name))]; const known = useProxies((s) => s.groups.includes(f.group));
  return (
    <div className="dgn-fail">
      <div className="dgn-failtop"><b className="wrap-any grow">{f.host}</b><span className="num muted" title={dateTime(f.last)}>{t.times(f.count)}, {ago(f.last)}</span></div>
      <p className={f.blocked ? undefined : 'is-bad'}>{causes[f.cause]}</p>
      <p className="muted wrap-any">{names.slice(0, 2).join(', ')}{names.length > 2 && ` ${t.devices(names.length - 2)}`} → {known ? <a href={href('proxies', { group: f.group })}>{f.group}</a> : f.group === 'DIRECT' ? t.direct : f.blocked ? t.wasBlocked : f.group}</p>
      <div className="dgn-acts"><a href={href('diagnostics', { host: f.host, device: names.length === 1 && d[0] ? names[0] : undefined })}>{t.reason}</a><button type="button" aria-expanded={raw} onClick={() => setRaw(!raw)}>{t.raw}</button></div>
      {raw && <pre className="dgn-code mono">{f.raw}</pre>}
    </div>
  );
});
export function FailuresTab() {
  const t = useM(m); const c = useM(common); const items = useFailures((s) => s.items); const since = useLogs((s) => s.since); const live = useLogs((s) => s.stream); const name = useDeviceName();
  const [kind, setKind] = useState<'e' | 'b'>('e'); const [q, setQ] = useState(''); const f = useFilter(q);
  const errors = useMemo(() => items.filter((x) => !x.blocked), [items]); const blocked = useMemo(() => items.filter((x) => x.blocked), [items]); const list = kind === 'e' ? errors : blocked;
  const shown = useMemo(() => (q ? list.filter((x) => f.test(`${x.host} ${x.group} ${devs(x).map(name).join(' ')} ${devs(x).join(' ')}`)) : list), [list, f, q, name]);
  const sick = useMemo(() => { const n = new Map<string, number>(); for (const x of errors) if (x.cause === 'node' || x.cause === 'auth') n.set(x.group, (n.get(x.group) ?? 0) + 1); const top = [...n].sort((a, b) => b[1] - a[1])[0]; return top && top[1] >= 3 ? top : null; }, [errors]);
  return (
    <>
      <div className="dgn-bar">
        <Segmented label={t.failures} value={kind} onChange={setKind} options={[{ value: 'e', label: t.errors, count: errors.length }, { value: 'b', label: t.blocked, count: blocked.length }]} />
        {list.length > 5 || q ? <SearchField value={q} onChange={setQ} placeholder={t.filter} /> : <span className="grow" />}
        <IconButton icon={Eraser} label={t.clear} disabled={!items.length} onClick={clearFailures} />
      </div>
      <p className="form-hint dgn-below">{live === 'open' || !since ? since ? t.since(new Date(since).toTimeString().slice(0, 5)) : null : t.logOff}</p>
      {sick && kind === 'e' && <div className="dgn-warn"><span className="grow">{t.fewNodes(sick[0], sick[1])}</span><a href={href('proxies', { group: sick[0] })}>{t.openGroup}</a></div>}
      {shown.length ? <div className="dgn-list"><VirtualList items={shown} keyOf={(x) => x.key} estimate={116} render={(x) => <Row f={x} />} label={kind === 'e' ? t.errors : t.blocked} /></div>
        : q ? <Empty icon={ListX} title={c.nothingFound} action={<Button onClick={() => setQ('')}>{c.clearSearch}</Button>} />
        : <Empty icon={CircleCheck} title={kind === 'e' ? t.failNone : t.blockNone}>{kind === 'e' ? t.failNoneBody : t.blockNoneBody}</Empty>}
    </>
  );
}
