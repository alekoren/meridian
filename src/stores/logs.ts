import { create } from 'zustand';
import { streams, type StreamState } from '@/api/client';
import type { StructuredLogMessage } from '@/api/types';
import { addFailure, type Failure, type Flow, parseFlow } from './logParse';
import { registerStore, useSession } from './session';
import { useSettings } from './settings';

export type Level = 'debug' | 'info' | 'warning' | 'error';
export interface LogLine { id: number; at: number; /** router clock, HH:MM:SS */ time: string; level: Level; text: string }
interface State {
  /** oldest first, frozen while paused */
  lines: LogLine[];
  /** lines below this level are not kept */
  level: Level;
  running: boolean; paused: boolean;
  /** lines collected while paused */
  behind: number;
  /** lines that did not fit even in the enlarged pause buffer */
  dropped: number;
  stream: StreamState;
  /** when collection started, ms */
  since: number | null;
}
export const useLogs = create<State>()(() => ({ lines: [], level: 'info', running: false, paused: false, behind: 0, dropped: 0, stream: 'connecting', since: null }));
/** Hosts that failed or were blocked, newest first. Collected from the same stream at any display level. */
export const useFailures = create<{ items: Failure[] }>()(() => ({ items: [] }));
export const RANK: Record<Level, number> = { debug: 0, info: 1, warning: 2, error: 3 };
const PAUSE_CAP = 20_000;
let buf: LogLine[] = []; let fresh: LogLine[] = []; let seq = 0; let extra = 0; let pausedAt = 0;
let failures = new Map<string, Failure>(); let dirty = false;
let timer: ReturnType<typeof setTimeout> | undefined; let stop: (() => void) | undefined; let streamLevel = '';
/** Latest successful route of each host, one per device. Short requests end between connection snapshots and are visible only here. */
const routes = new Map<string, Route[]>(); const ROUTES_CAP = 2000;
export interface Route extends Flow { at: number }
function addRoute(text: string, at: number) {
  const f = parseFlow(text); if (!f?.host || f.error) return;
  const old = routes.get(f.host)?.filter((r) => r.src !== f.src).slice(0, 7) ?? [];
  routes.delete(f.host); routes.set(f.host, [{ ...f, at }, ...old]);
  if (routes.size > ROUTES_CAP) routes.delete(routes.keys().next().value!);
}
/** Newest first. */
export const routesOf = (host: string): readonly Route[] => routes.get(host) ?? [];
const norm = (l: string): Level => (l === 'warn' || l === 'warning' ? 'warning' : l === 'error' || l === 'debug' ? l : 'info');

function flush() {
  clearTimeout(timer); timer = undefined;
  const { paused, dropped } = useLogs.getState(); const { logLimit } = useSettings.getState();
  const cap = paused ? logLimit + PAUSE_CAP : logLimit + extra;
  let next = fresh.length ? buf.concat(fresh) : buf; fresh = [];
  const over = Math.max(0, next.length - cap);
  if (over) next = next.slice(over);
  buf = next;
  if (dirty) { dirty = false; useFailures.setState({ items: [...failures.values()].reverse() }); }
  if (!paused) { if (useLogs.getState().lines !== buf) useLogs.setState({ lines: buf, behind: 0 }); return; }
  let behind = 0; for (let i = buf.length - 1; i >= 0 && buf[i]!.id > pausedAt; i--) behind++;
  useLogs.setState({ behind, dropped: dropped + (behind === buf.length ? over : 0) });
}
export function ingestLog(m: Partial<StructuredLogMessage> & { type?: string; payload?: string }, at = Date.now()) {
  const level = norm(m.level ?? m.type ?? 'info'); const text = (m.message ?? m.payload ?? '').trimEnd();
  if (addFailure(failures, text, at)) dirty = true; else addRoute(text, at);
  if (RANK[level] >= RANK[useLogs.getState().level]) fresh.push({ id: ++seq, at, time: m.time ?? '', level, text });
  timer ??= setTimeout(flush, 250);
}
/** At least `info` is always requested: blocked hosts are logged there, whatever the console shows. */
function subscribe() {
  stop?.();
  streamLevel = useLogs.getState().level === 'debug' ? 'debug' : 'info';
  stop = streams.logs(streamLevel as 'debug' | 'info', (m) => ingestLog(m), (stream) => useLogs.setState({ stream }));
}
/** Called once by the shell; the log screen calls it again to change the level. Collects while the panel is open. */
export function startLogs(level?: Level) {
  const s = useLogs.getState();
  if (level && level !== s.level) useLogs.setState({ level });
  if (!s.running) useLogs.setState({ running: true, since: Date.now() });
  if (useSession.getState().status === 'online' && (!stop || (useLogs.getState().level === 'debug' ? 'debug' : 'info') !== streamLevel)) subscribe();
}
/** Freezes `lines`. Collection continues in an enlarged buffer, and every collected line is shown on resume. */
export function pauseLogs(paused: boolean) {
  if (paused === useLogs.getState().paused) return;
  flush();
  if (paused) { pausedAt = seq; useLogs.setState({ paused, behind: 0, dropped: 0 }); return; }
  extra = Math.min(PAUSE_CAP, useLogs.getState().behind);
  useLogs.setState({ paused }); flush();
}
export function clearLogs() { buf = []; fresh = []; extra = 0; pausedAt = seq; useLogs.setState({ lines: [], behind: 0, dropped: 0 }); }
export function clearFailures() { failures = new Map(); useFailures.setState({ items: [] }); }
export const flushLogsForTest = flush;
registerStore({
  reset: () => { stop?.(); stop = undefined; clearTimeout(timer); timer = undefined; clearLogs(); clearFailures(); routes.clear(); useLogs.setState({ paused: false, stream: 'connecting', since: useLogs.getState().running ? Date.now() : null }); },
  online: () => { if (useLogs.getState().running) subscribe(); },
});
