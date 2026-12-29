import { Copy, ListFilter, ListX, RefreshCw, TriangleAlert } from 'lucide-react';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import type { Rule } from '@/api/types';
import { useCanWrite, useFilter, usePolling } from '@/app/hooks';
import { navMsgs } from '@/app/nav';
import { href, navigate, useParam } from '@/app/router';
import { common, getM, useM } from '@/i18n';
import { ago, dateTime, int, percent } from '@/lib/format';
import { yamlText } from '@/features/connections/model';
import { useProxies } from '@/stores/proxies';
import { loadRules, type RuleRow, same, setRulesDisabled, useRules } from '@/stores/rules';
import { useUi } from '@/stores/settings';
import { Badge, Button, cx, Empty, IconButton, KeyValues, SearchField, Segmented, Select, Sheet, Skeleton, Switch, Toolbar, PageHeader } from '@/ui';
import { copy, confirm, toast } from '@/ui/toast';
import { useSettings } from '@/stores/settings';
import { VirtualList } from '@/ui/VirtualList';
import { configLine, hidesWords, isBlock, m, neverHit, risk, type SortKey, type StateKey, typeMsgs } from './meta';
import { Sets } from './Sets';
import './rules.css';

const blob = new WeakMap<Rule, string>();
const searchText = (r: RuleRow) => { let s = blob.get(r); if (s === undefined) blob.set(r, (s = `${r.index + 1} ${configLine(r)} ${r.type} ${r.payload}`)); return s; };
/** Epoch or zero time means "never". */
const lastHit = (r: Rule) => { const t = r.extra?.hitCount ? Date.parse(r.extra.hitAt) : 0; return t > 0 ? t : 0; };

async function toggle(rows: RuleRow[], disabled: boolean) {
  if (useSettings.getState().viewOnly) return; // the undo button of a message outlives the switch to view-only
  const t = getM(m); const r = rows[0]!; const why = disabled ? risk(r) : null;
  if (why && !(await confirm({ title: t.riskTitle(r.index + 1), body: why === 'match' ? t.riskMatch(r.proxy) : t.riskLan, confirmLabel: t.turnOff, danger: true }))) return;
  try {
    await setRulesDisabled(rows, disabled);
    if (rows.length > 1) toast(t.allOn, 'good');
    else toast(disabled ? t.offDone(r.index + 1) : t.onDone(r.index + 1), 'good', disabled ? { label: t.undo, run: () => void toggle([r], false) } : undefined);
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'aborted') return;
    const s = e instanceof Error ? e.message : String(e);
    toast(s === 'changed' ? t.changed : s === 'not-applied' ? t.notApplied : e instanceof ApiError && e.kind === 'unsupported' ? t.unsupported : t.failed(s), 'bad');
  }
}

const Target = ({ rule }: { rule: Rule }) => {
  const group = useProxies((s) => rule.type !== 'SubRules' && s.groups.includes(rule.proxy));
  return group ? <a className="rul-to truncate" href={href('proxies', { group: rule.proxy })} title={rule.proxy} onClick={(e) => e.stopPropagation()}>{rule.proxy}</a> : <span className={cx('rul-to truncate', isBlock(rule.proxy) && 'is-block')} title={rule.proxy}>{rule.proxy}</span>;
};
const Row = memo(function Row({ rule, last, entries, busy, canToggle, counts, onOpen }: { rule: RuleRow; last: string; entries?: number; busy: boolean; canToggle: boolean; counts: boolean; onOpen: (r: RuleRow) => void }) {
  const t = useM(m); const names = useM(typeMsgs) as Record<string, string>; const off = !!rule.extra?.disabled; const x = rule.extra; const at = lastHit(rule); const n = entries ?? (rule.size > 0 ? rule.size : undefined);
  return (
    <div className={cx('rul-row', off && 'is-off', !counts && 'no-counts')} onClick={() => onOpen(rule)}>
      <span className="rul-no num">{rule.index + 1}</span>
      <button type="button" className="rul-what" aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); onOpen(rule); }}>
        <b className={cx('wrap-any', rule.payload && 'mono')}>{rule.payload || t.everything}</b>
        <small>{names[rule.type] ?? rule.type}{n != null && <span className="num"> · {t.records(n, int(n))}</span>}{off && <Badge tone="fair">{t.offTag} {t.untilRestart}</Badge>}</small>
      </button>
      <span className="rul-dest"><i aria-hidden>→</i><Target rule={rule} /></span>
      {counts && x && <>
        <span className="rul-hit num" title={at ? dateTime(at) : undefined}><span className="rul-l">{x.hitCount ? t.hits(int(x.hitCount)) : t.none}</span><span className="rul-d">{x.hitCount ? int(x.hitCount) : '0'}</span></span>
        <span className="rul-miss num"><span className="rul-l">{t.misses(int(x.missCount))}</span><span className="rul-d">{int(x.missCount)}</span></span>
        <span className="rul-last num">{last || <span className="rul-d">–</span>}</span>
      </>}
      {canToggle && <span className="rul-sw" onClick={(e) => e.stopPropagation()}><Switch checked={!off} disabled={busy} label={t.toggle(rule.index + 1)} onChange={(v) => void toggle([rule], !v)} /></span>}
    </div>
  );
});

function Details({ rule, onClose, canToggle }: { rule: RuleRow | undefined; onClose: () => void; canToggle: boolean }) {
  const t = useM(m); const names = useM(typeMsgs) as Record<string, string>; const c = useM(common); const set = useRules((s) => s.providers.find((p) => rule?.type === 'RuleSet' && p.name === rule.payload)); const busy = useRules((s) => !!rule && s.busyRules.has(rule.index)); const isGroup = useProxies((s) => !!rule && rule.type !== 'SubRules' && s.groups.includes(rule.proxy));
  if (!rule) return null;
  const x = rule.extra; const at = lastHit(rule); const total = (x?.hitCount ?? 0) + (x?.missCount ?? 0); const line = configLine(rule); const n = set?.ruleCount ?? (rule.size > 0 ? rule.size : undefined);
  return (
    <Sheet open onClose={onClose} title={rule.payload || t.everything} subtitle={`№ ${rule.index + 1} · ${names[rule.type] ?? rule.type}`}
      footer={<><Button icon={Copy} onClick={() => void copy(yamlText(line))}>{t.copyLine}</Button>{canToggle && <Button variant={x?.disabled ? 'primary' : 'soft'} busy={busy} onClick={() => void toggle([rule], !x?.disabled)}>{x?.disabled ? c.on : t.turnOff}</Button>}</>}>
      {x?.disabled && <p className="rul-note"><TriangleAlert size={16} />{t.offTag} {t.untilRestart}</p>}
      <KeyValues items={[
        [t.line, <code key="l" className="mono">{line}</code>], [t.colTo, rule.type === 'SubRules' ? `${t.subRule}: ${rule.proxy}` : rule.proxy], [t.entries, n != null && int(n)],
        [t.colHits, x && int(x.hitCount)], [t.colMiss, x && int(x.missCount)], [t.share, !!total && t.shareOf(percent(x!.hitCount / total), int(total))], [t.colLast, x && (at ? `${ago(at)}, ${dateTime(at)}` : t.none)],
      ]} />
      {hidesWords(rule) && <p className="form-hint rul-gap">{t.words}</p>}
      {x && <p className="form-hint rul-gap">{t.since}</p>}
      <div className="rul-links">
        <Button onClick={() => navigate('connections', { rule: `${rule.type},${rule.payload}` })}>{t.openConns}</Button>
        {isGroup && <Button onClick={() => navigate('proxies', { group: rule.proxy })}>{t.openTarget}</Button>}
        {set && <Button onClick={() => navigate('rules', { tab: 'providers', q: set.name })}>{t.openSet}</Button>}
      </div>
    </Sheet>
  );
}

export default function RulesPage() {
  const t = useM(m); const c = useM(common); const [tab, setTab] = useParam('tab'); const providers = tab === 'providers';
  const total = useRules((s) => s.rules.length); const sets = useRules((s) => s.providers.length); const loaded = useRules((s) => s.loaded);
  const [busy, setBusy] = useState(false);
  // 10 000 rules are a 2.5 MB answer: ask the router less often.
  usePolling(() => void loadRules(), total > 3000 ? 60_000 : total > 1000 ? 20_000 : 10_000);
  return (
    <>
      <PageHeader title={useM(navMsgs).rules} meta={loaded ? (providers ? t.setsCount(sets) : t.count(total)) : undefined}
        actions={<><Segmented label={t.tabs} value={providers ? 'providers' : 'rules'} onChange={(v) => { if (v === 'providers') setTab(v); else navigate('rules', {}, true); }} options={[{ value: 'rules', label: t.rules }, { value: 'providers', label: t.sets, count: loaded ? sets : undefined }]} /><IconButton icon={RefreshCw} label={c.refresh} busy={busy} onClick={async () => { setBusy(true); await loadRules(); setBusy(false); }} /></>} />
      {providers ? <Sets /> : <RuleList />}
    </>
  );
}
function RuleList() {
  const t = useM(m); const c = useM(common); const names = useM(typeMsgs) as Record<string, string>; const write = useCanWrite();
  const { rules, loaded, error, providers, busyRules } = useRules();
  const [q, setQ] = useParam('q'); const [type, setType] = useState(''); const [target, setTarget] = useState(''); const [kept, keep] = useUi<StateKey>('rules.state', 'all', ['all', 'never', 'off']); const [sort, setSort] = useUi<SortKey>('rules.sort', 'order', ['order', 'hits', 'recent']); const [open, setOpen] = useState<RuleRow | null>(null);
  // A link to certain rules carries `all`: the filter remembered from last time would hide them.
  const [all, setAll] = useParam('all'); const state = all ? 'all' : kept; const setState = (v: StateKey) => { if (all) setAll(''); keep(v); };
  const dq = useDeferredValue(q); const f = useFilter(dq);
  const counts = rules.some((r) => r.extra); const canToggle = write && counts;
  const types = useMemo(() => tally(rules.map((r) => r.type)), [rules]); const targets = useMemo(() => tally(rules.map((r) => r.proxy)), [rules]);
  const off = useMemo(() => rules.filter((r) => r.extra?.disabled), [rules]); const never = useMemo(() => rules.filter(neverHit).length, [rules]);
  const entries = useMemo(() => new Map(providers.map((p) => [p.name, p.ruleCount])), [providers]);
  // Which rows are shown, and in what order, is decided when filters change, not when counters tick: rows must not jump under the finger.
  const latest = useRef(rules); latest.current = rules;
  const shape = useMemo(() => rules.map((r) => `${r.type},${r.payload},${r.proxy}`).join('\n'), [rules]); const offKey = state === 'off' ? off.length : 0;
  const order = useMemo(() => {
    const list = latest.current.filter((r) => (!type || r.type === type) && (!target || r.proxy === target) && (state === 'all' || (state === 'never' ? neverHit(r) : r.extra?.disabled)) && f.test(searchText(r)));
    if (sort === 'hits') list.sort((a, b) => (b.extra?.hitCount ?? 0) - (a.extra?.hitCount ?? 0)); else if (sort === 'recent') list.sort((a, b) => lastHit(b) - lastHit(a));
    return list.map((r) => r.index);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape, offKey, type, target, state, sort, f]);
  const byIndex = useMemo(() => new Map(rules.map((r) => [r.index, r])), [rules]);
  const rows = useMemo(() => order.map((i) => byIndex.get(i)).filter((r) => r !== undefined), [order, byIndex]);
  const onOpen = useCallback((r: RuleRow) => setOpen(r), []);
  // Positions shift when the config is reloaded: the window must not turn to another rule.
  const at = open ? byIndex.get(open.index) : undefined; const opened = open && same(open, at) ? at : undefined;
  useEffect(() => { if (loaded && open && !opened) setOpen(null); }, [loaded, open, opened]);
  const filtered = !!(q || type || target || state !== 'all'); const reset = () => { setQ(''); setType(''); setTarget(''); setState('all'); };
  useEffect(() => { if (type && !types.some(([k]) => k === type)) setType(''); if (target && !targets.some(([k]) => k === target)) setTarget(''); }, [types, targets, type, target]);

  if (!loaded) return error ? <Empty icon={TriangleAlert} title={t.loadError} action={<Button onClick={() => void loadRules()}>{c.retry}</Button>}>{error}</Empty> : <div className="rul-skel" aria-busy>{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} h={54} r={9} />)}</div>;
  if (!rules.length) return <Empty icon={ListFilter} title={t.emptyTitle}>{t.emptyBody}</Empty>;
  return (
    <>
      {off.length > 0 && <div className="rul-banner"><TriangleAlert size={16} /><span className="grow">{t.offBanner(off.length)}</span>{canToggle && <Button variant="ghost" busy={off.some((r) => busyRules.has(r.index))} onClick={() => void toggle(off, false)}>{t.enableAll}</Button>}</div>}
      <Toolbar>
        <SearchField value={q} onChange={setQ} placeholder={t.search} aria-invalid={f.invalid} />
        <div className="rul-filters">
          <Select label={t.type} value={type} onChange={setType} options={[{ value: '', label: t.anyType }, ...types.map(([k, n]) => ({ value: k, label: `${names[k] ?? k} (${n})` }))]} />
          <Select label={t.target} value={target} onChange={setTarget} options={[{ value: '', label: t.anyTarget }, ...targets.map(([k, n]) => ({ value: k, label: `${k} (${n})` }))]} />
          {counts && <Select<StateKey> label={t.state} value={state} onChange={setState} options={[{ value: 'all', label: t.anyState }, { value: 'never', label: `${t.never} (${never})` }, { value: 'off', label: `${t.off} (${off.length})` }]} />}
          {counts && <Select<SortKey> label={t.sort} value={sort} onChange={setSort} options={[{ value: 'order', label: t.order }, { value: 'hits', label: t.byHits }, { value: 'recent', label: t.byRecent }]} />}
        </div>
        {filtered && <span className="muted num rul-shown" role="status">{f.invalid ? t.badRegex : t.shown(rows.length, rules.length)}</span>}
      </Toolbar>
      <p className="form-hint rul-how">{t.how} {counts ? t.since : t.old}</p>
      {rows.length ? <div className="rul-list">
        <div className={cx('rul-row rul-headrow', !counts && 'no-counts')} aria-hidden><span>{t.colNo}</span><span>{t.colWhat}</span><span>{t.colTo}</span>{counts && <><span>{t.colHits}</span><span>{t.colMiss}</span><span>{t.colLast}</span></>}<span /></div>
        <VirtualList items={rows} keyOf={(r) => r.index} estimate={62} label={t.rules} render={(r) => <Row rule={r} last={lastHit(r) ? ago(lastHit(r)) : ''} entries={r.type === 'RuleSet' ? entries.get(r.payload) : undefined} busy={busyRules.has(r.index)} canToggle={canToggle} counts={counts} onOpen={onOpen} />} />
      </div> : <Empty icon={ListX} title={c.nothingFound} action={<Button onClick={reset}>{t.reset}</Button>}>{f.invalid ? t.badRegex : t.filteredBody}</Empty>}
      <Details rule={opened} onClose={() => setOpen(null)} canToggle={canToggle} />
    </>
  );
}
function tally(list: string[]) { const n = new Map<string, number>(); for (const x of list) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1]); }
