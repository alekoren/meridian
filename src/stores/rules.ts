import { create } from 'zustand';
import { api, ApiError } from '@/api/client';
import type { Rule, RuleProvider } from '@/api/types';
import { dict } from '@/lib/id';
import { registerStore, useSession } from './session';

export interface RuleRow extends Rule { index: number }
interface State {
  loaded: boolean; error: string | null; rules: RuleRow[]; providers: RuleProvider[]; providersError: string | null;
  busyProviders: ReadonlySet<string>; busyRules: ReadonlySet<number>;
  /** last failed update, by provider name */
  updateErrors: Record<string, string>;
  /** "update all" in progress */
  updating: { done: number; total: number } | null;
}
const empty: State = { loaded: false, error: null, rules: [], providers: [], providersError: null, busyProviders: new Set(), busyRules: new Set(), updateErrors: dict(), updating: null };
export const useRules = create<State>()(() => empty);
const set = useRules.setState;
const get = useRules.getState;
const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const same = (a: Rule, b: Rule | undefined) => !!b && a.type === b.type && a.payload === b.payload && a.proxy === b.proxy;
const equal = (a: RuleRow | undefined, b: Rule, index: number) => !!a && a.index === index && same(a, b) && a.size === b.size && a.extra?.hitCount === b.extra?.hitCount && a.extra?.missCount === b.extra?.missCount && a.extra?.disabled === b.extra?.disabled && a.extra?.hitAt === b.extra?.hitAt;
/** Unchanged rows keep their identity, so memoised rows do not render again. */
export const toRows = (list: Rule[] | null | undefined, old: RuleRow[]): RuleRow[] => (list ?? []).map((x, i) => { const index = x.index ?? i; return equal(old[i], x, index) ? old[i]! : { ...x, index }; });

let loading: Promise<void> | null = null;
let loadingEpoch = -1;
/** Bumped when another core is chosen. Unlike `epoch` it stays the same when the link to this core comes back. */
let owner = 0;
/** Bumped around every change of the flags: a list requested before it is outdated. */
let edits = 0;
/** Concurrent calls share one request, unless the link was renewed since: that answer will be dropped. */
export function loadRules(): Promise<void> {
  const epoch = useSession.getState().epoch; if (loading && loadingEpoch === epoch) return loading;
  const mine: Promise<void> = (async () => {
    const seen = edits; const core = owner;
    try {
      let providersError: string | null = null;
      const [r, p] = await Promise.all([api.rules(), api.ruleProviders().catch((e) => { providersError = text(e); return null; })]);
      if (core !== owner || epoch !== useSession.getState().epoch) return; // the epoch only grows once the other core answers
      set((s) => ({ loaded: true, error: null, rules: seen !== edits && s.loaded ? s.rules : toRows(r?.rules, s.rules), providers: p ? Object.values(p.providers ?? {}) : s.providers, providersError }));
    } catch (e) { if (!(e instanceof ApiError && e.kind === 'aborted') && epoch === useSession.getState().epoch) set({ error: text(e) }); }
  })().finally(() => { if (loading === mine) loading = null; });
  loading = mine; loadingEpoch = epoch; return mine;
}
/**
 * The core addresses rules by position, and positions shift when the config is reloaded.
 * Re-reads the list first and throws 'changed' if any chosen rule moved; afterwards reads the flags back
 * and throws 'not-applied' if the core ignored the request.
 */
export async function setRulesDisabled(rows: RuleRow[], disabled: boolean) {
  edits++; set((s) => ({ busyRules: new Set([...s.busyRules, ...rows.map((r) => r.index)]) }));
  try {
    const before = toRows((await api.rules()).rules, get().rules); const at = new Map(before.map((r) => [r.index, r]));
    if (!rows.every((r) => same(r, at.get(r.index)))) { set({ rules: before }); throw new Error('changed'); }
    await api.disableRules(Object.fromEntries(rows.map((r) => [r.index, disabled])));
    const after = toRows((await api.rules()).rules, before); set({ rules: after });
    const now = new Map(after.map((r) => [r.index, r]));
    if (!rows.every((r) => same(r, now.get(r.index)))) throw new Error('changed');
    if (!rows.every((r) => !!now.get(r.index)?.extra?.disabled === disabled)) throw new Error('not-applied');
  }
  finally { edits++; set((s) => { const b = new Set(s.busyRules); rows.forEach((r) => b.delete(r.index)); return { busyRules: b }; }); }
}
async function updateOne(name: string): Promise<boolean> {
  const epoch = useSession.getState().epoch;
  set((s) => { const updateErrors = dict(s.updateErrors); delete updateErrors[name]; return { updateErrors, busyProviders: new Set([...s.busyProviders, name]) }; });
  try { await api.updateRuleProvider(name); return true; }
  catch (e) { if (epoch === useSession.getState().epoch && !(e instanceof ApiError && e.kind === 'aborted')) set((s) => ({ updateErrors: dict(s.updateErrors, { [name]: text(e) }) })); return false; }
  finally { set((s) => { const b = new Set(s.busyProviders); b.delete(name); return { busyProviders: b }; }); }
}
/** Resolves to false on failure; the reason is in `updateErrors`. */
export async function updateRuleProvider(name: string): Promise<boolean> { const ok = await updateOne(name); await loadRules(); return ok; }
let cancelled = false;
export const cancelProviderUpdates = () => { cancelled = true; };
/** Two at a time: each download also rebuilds a set in router memory. Returns how many failed; null = another core was chosen meanwhile. */
export async function updateRuleProviders(names: string[]): Promise<number | null> {
  if (get().updating || !names.length) return 0;
  cancelled = false; let i = 0; let failed = 0; const core = owner;
  set({ updating: { done: 0, total: names.length } });
  const work = async () => { while (i < names.length && !cancelled && core === owner) { if (!(await updateOne(names[i++]!))) failed++; set((s) => ({ updating: s.updating && { ...s.updating, done: s.updating.done + 1 } })); } };
  await Promise.all([work(), work()]);
  if (core !== owner) return null;
  set({ updating: null }); await loadRules();
  return failed;
}
registerStore({ reset: () => { owner++; loading = null; set(empty); }, online: () => { if (get().loaded) void loadRules(); } });
