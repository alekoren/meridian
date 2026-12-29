import { ListTree, ListX, RefreshCw, Square, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import type { RuleProvider } from '@/api/types';
import { useCanWrite, useFilter } from '@/app/hooks';
import { href, useParam } from '@/app/router';
import { common, getM, useM } from '@/i18n';
import { ago, dateTime, int } from '@/lib/format';
import { cancelProviderUpdates, loadRules, updateRuleProvider, updateRuleProviders, useRules } from '@/stores/rules';
import { Button, Empty, IconButton, SearchField, Skeleton, Toolbar } from '@/ui';
import { toast } from '@/ui/toast';
import { VirtualList } from '@/ui/VirtualList';
import { m } from './meta';

const canUpdate = (p: RuleProvider) => p.vehicleType !== 'Inline';
async function one(name: string) { if (await updateRuleProvider(name)) toast(getM(m).setOk(name), 'good'); }
let stopped = false;
const stop = () => { stopped = true; cancelProviderUpdates(); };
async function all(names: string[]) { stopped = false; const bad = await updateRuleProviders(names); const t = getM(m); if (bad === null || (stopped && !bad)) return; toast(bad ? t.someBad(bad) : t.allOk, bad ? 'bad' : 'good'); }

export function Sets() {
  const t = useM(m); const c = useM(common); const write = useCanWrite(); const [q, setQ] = useParam('q'); const f = useFilter(q);
  const { providers, rules, loaded, error, providersError, busyProviders, updateErrors, updating } = useRules();
  const used = useMemo(() => { const n = new Map<string, number>(); for (const p of providers) n.set(p.name, 0); for (const r of rules) { if (r.type === 'RuleSet') n.set(r.payload, (n.get(r.payload) ?? 0) + 1); else for (const x of r.payload.matchAll(/RuleSet,([^)]+)\)/g)) n.set(x[1]!, (n.get(x[1]!) ?? 0) + 1); } return n; }, [providers, rules]);
  const list = useMemo(() => [...providers].sort((a, b) => a.name.localeCompare(b.name)).filter((p) => f.test(p.name)), [providers, f]);
  const failed = error && !loaded ? error : providersError && !providers.length ? providersError : null;
  if (failed) return <Empty icon={TriangleAlert} title={t.setsError} action={<Button onClick={() => void loadRules()}>{c.retry}</Button>}>{failed}</Empty>;
  if (!loaded) return <div className="rul-skel" aria-busy>{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} h={64} r={9} />)}</div>;
  if (!providers.length) return <Empty icon={ListTree} title={t.setsEmpty}>{t.setsEmptyBody}</Empty>;
  const names = providers.filter(canUpdate).map((p) => p.name);
  const row = (p: RuleProvider) => {
    const at = Date.parse(p.updatedAt); const n = used.get(p.name) ?? 0; const bad = updateErrors[p.name];
    const kind = p.behavior === 'Domain' ? t.behDomain : p.behavior === 'IPCIDR' ? t.behIp : t.behMixed; const from = p.vehicleType === 'HTTP' ? t.vehHttp : p.vehicleType === 'File' ? t.vehFile : p.vehicleType === 'Inline' ? t.vehInline : p.vehicleType;
    return (
      <div className="rul-set">
        <div className="grow">
          <b className="wrap-any">{p.name}</b>
          <div className="rul-setmeta num"><span>{t.records(p.ruleCount, int(p.ruleCount))}</span><span>{kind}, {from}</span>{canUpdate(p) && <span title={at > 0 ? dateTime(at) : undefined}>{at > 0 ? t.updated(ago(at)) : t.neverUpdated}</span>}{n ? <a href={href('rules', { q: `RULE-SET,${p.name}`, all: '1' })}>{t.usedBy(n)}</a> : <span>{t.unused}</span>}</div>
          {bad ? <p className="form-error wrap-any" role="alert">{t.failed(bad)}. {p.ruleCount > 0 ? t.keepOld : t.emptySet}</p> : p.ruleCount === 0 && <p className="rul-warn">{t.emptySet}</p>}
        </div>
        {write && canUpdate(p) && <IconButton icon={RefreshCw} label={t.updateOne(p.name)} busy={busyProviders.has(p.name)} disabled={busyProviders.has(p.name)} onClick={() => void one(p.name)} />}
      </div>);
  };
  return (
    <>
      <Toolbar>
        <SearchField value={q} onChange={setQ} />
        {write && names.length > 0 && (updating ? <div className="row rul-prog" role="status"><span className="meter"><i style={{ width: `${(updating.done / updating.total) * 100}%`, background: 'var(--accent)' }} /></span><span className="num">{t.progress(updating.done, updating.total)}</span><Button icon={Square} onClick={stop}>{t.stop}</Button></div> : <Button icon={RefreshCw} onClick={() => void all(names)}>{t.updateAll}</Button>)}
      </Toolbar>
      {list.length ? <div className="rul-list"><VirtualList items={list} keyOf={(p) => p.name} estimate={68} label={t.sets} render={row} /></div> : <Empty icon={ListX} title={c.nothingFound} action={<Button onClick={() => setQ('')}>{c.clearSearch}</Button>} />}
    </>
  );
}
