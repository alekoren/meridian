import { create } from 'zustand';
import { ApiError } from '@/api/client';
import type { Configs, ConfigsPatch, Mode } from '@/api/types';
import { defineMessages, getM } from '@/i18n';
import { readJson, writeJson } from '@/lib/storage';
import { confirm, toast } from '@/ui/toast';
import { patchConfigs, refreshConfigs, useSession } from './session';

const m = defineMessages({
  globalAsk: ['Весь трафик пойдёт через группу GLOBAL', 'All traffic will use the GLOBAL group'], globalBody: ['Правила перестанут работать: и российские сайты, и локальные исключения пойдут через один узел.', 'Rules stop working: local sites and exceptions will all use one node.'],
  directAsk: ['Весь трафик пойдёт напрямую', 'All traffic will go direct'], directBody: ['Прокси перестанет использоваться, сайты увидят адрес вашего провайдера.', 'The proxy will not be used and sites will see your ISP address.'], turn: ['Переключить', 'Switch'],
  failed: [(x: string) => `Ядро не приняло: ${x}. Причина обычно есть в журнале.`, (x: string) => `The core did not accept: ${x}. The log usually has the reason.`], applied: ['Применено до перезапуска', 'Applied until restart'],
  na: ['Эта версия ядра так не умеет', 'This core version cannot do that'],
});

/**
 * PATCH /configs lives in memory only. Remember what was changed from this browser so the user can copy it
 * into the config file or put it back. A "path" is a top-level key or `tun.<key>`.
 */
export interface Change { from: unknown; to: unknown }
type Changes = Record<string, Change>;
const slot = () => `pending.${useSession.getState().activeId}`;
export const usePending = create<{ changes: Changes }>()(() => ({ changes: readJson<Changes>(slot(), {}) }));
const write = (changes: Changes) => { usePending.setState({ changes }); writeJson(slot(), changes); };
export const loadPending = () => usePending.setState({ changes: readJson<Changes>(slot(), {}) });
// The list belongs to one core: a change made from any screen must be added to that core's list.
useSession.subscribe((s, p) => { if (s.activeId !== p.activeId) loadPending(); });
// Another tab changed something on the same core: writing our older list over it would lose that change.
if (typeof addEventListener === 'function') addEventListener('storage', (e) => { if (e.key === `meridian:${slot()}`) loadPending(); });
/** A value that is back to the original means the core restarted or re-read its file: nothing to save any more. */
export function reconcile(changes: Changes, cfg: Configs): Changes { return Object.fromEntries(Object.entries(changes).filter(([path, c]) => !equal(readPath(cfg, path), c.from)).map(([path, c]) => [path, { from: c.from, to: readPath(cfg, path) }])); }
export function reconcilePending(cfg: Configs) { const now = usePending.getState().changes; const next = reconcile(now, cfg); if (JSON.stringify(now) !== JSON.stringify(next)) write(next); }
export const forgetPending = () => write({});
/** PUT /configs?force=false applies the file again except for these: what was changed here stays in force. */
const KEPT = ['port', 'socks-port', 'redir-port', 'tproxy-port', 'mixed-port', 'allow-lan', 'bind-address'];
export const forgetReread = () => write(Object.fromEntries(Object.entries(usePending.getState().changes).filter(([path]) => KEPT.includes(path))));

export const readPath = (c: Configs | null, path: string): unknown => { const [a, b] = path.split('.'); const v = (c as Record<string, unknown> | null)?.[a!]; return b ? (v as Record<string, unknown> | undefined)?.[b] : v; };
/** `tun` must always carry `enable`: without it the core turns TUN off. */
export function buildPatch(cfg: Configs, values: Record<string, unknown>): ConfigsPatch {
  const out: Record<string, unknown> = {};
  for (const [path, v] of Object.entries(values)) {
    const [a, b] = path.split('.');
    if (b) out[a!] = { enable: !!cfg.tun?.enable, ...(out[a!] as object | undefined), [b]: v }; else out[a!] = v;
  }
  return out as ConfigsPatch;
}
/** Applies, re-reads, and returns the paths the core did not accept. */
export async function applyConfig(values: Record<string, unknown>): Promise<string[]> {
  let before = useSession.getState().configs; if (!before) return Object.keys(values);
  // `enable` has to go along with any other tun key, and the value on screen may be old: another browser could have switched TUN.
  if (Object.keys(values).some((p) => p.startsWith('tun.')) && !('tun.enable' in values)) {
    before = await refreshConfigs();
    // Sent anyway, so check it too: when TUN fails to start with the new value, the core keeps the value and turns TUN off.
    values = { ...values, 'tun.enable': !!before.tun?.enable };
  }
  // Read before the request: the screen reconciles as soon as the new config arrives and forgets what was put back.
  const known = usePending.getState().changes;
  const after = await patchConfigs(buildPatch(before, values));
  const changes = { ...usePending.getState().changes }; const failed: string[] = [];
  for (const [path, want] of Object.entries(values)) {
    const got = readPath(after, path);
    if (!equal(got, want)) { failed.push(path); }
    const from = known[path] ? known[path].from : readPath(before, path);
    if (equal(from, got)) delete changes[path]; else changes[path] = { from, to: got };
  }
  write(changes);
  return failed;
}
function equal(a: unknown, b: unknown) { return typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : JSON.stringify(a) === JSON.stringify(b); }

const scalar = (v: unknown) => (typeof v === 'string' ? (/^[A-Za-z][\w./-]*$/.test(v) && !/^(on|off|yes|no|true|false|null|y|n)$/i.test(v) ? v : JSON.stringify(v)) : String(v));
export function toYaml(changes: Changes): string {
  const top: string[] = []; const nested: Record<string, string[]> = {};
  for (const [path, { to }] of Object.entries(changes)) { const [a, b] = path.split('.'); if (b) (nested[a!] ??= []).push(`  ${b}: ${scalar(to)}`); else top.push(`${a}: ${scalar(to)}`); }
  return [...top, ...Object.entries(nested).flatMap(([k, l]) => [`${k}:`, ...l])].join('\n') + '\n';
}

/** applyConfig with the outcome shown to the user. Resolves to true when the core reports the new values. */
export async function setConfig(values: Record<string, unknown>): Promise<boolean> {
  const t = getM(m);
  try { const bad = await applyConfig(values); if (bad.length) toast(t.failed(bad.join(', ')), 'bad'); else toast(t.applied, 'good'); return !bad.length; }
  catch (e) { if (!(e instanceof ApiError && e.kind === 'aborted')) toast(e instanceof ApiError ? (e.kind === 'unsupported' ? t.na : e.message) : String(e), 'bad'); return false; }
}
/** What the two modes that switch rules off lead to. */
export function modeRisk(mode: unknown) { const t = getM(m); return mode === 'global' ? t.globalBody : mode === 'direct' ? t.directBody : null; }
/** Asks before the two modes that switch rules off. */
export async function changeMode(mode: Mode): Promise<boolean> {
  const t = getM(m);
  if (mode === 'global' && !(await confirm({ title: t.globalAsk, body: t.globalBody, confirmLabel: t.turn, danger: true }))) return false;
  if (mode === 'direct' && !(await confirm({ title: t.directAsk, body: t.directBody, confirmLabel: t.turn, danger: true }))) return false;
  return setConfig({ mode });
}
