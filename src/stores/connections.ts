import { create } from 'zustand';
import { api, ApiError, streams, type StreamState } from '@/api/client';
import type { Connection, ConnectionsSnapshot } from '@/api/types';
import { cleanIp, siteOf } from '@/lib/domain';
import { beginTick, endTick, resetDeviceStats, trackConn } from './deviceStats';
import { recordDeltas } from './history';
import { registerStore } from './session';
import { useSettings } from './settings';

export interface Conn extends Connection {
  /** bytes per second over the real time between snapshots */
  upSpeed: number; downSpeed: number;
  /** host, sniffed host, or destination ip */
  target: string;
  /** registrable domain of `target`, or the ip */
  site: string;
  /** DIRECT, REJECT, or the outermost group the traffic leaves through */
  exit: string;
  /** cleaned source ip; '' for the router itself (the core's own and loopback traffic) */
  device: string;
  startMs: number;
  /** last time bytes moved; for a connection opened before the panel, the time it was first seen */
  lastData: number;
  /** set once the connection has disappeared */
  closedAt?: number;
}
interface State {
  /** newest snapshot */
  active: Conn[];
  /** newest first, limited by settings.closedLimit */
  closed: Conn[];
  uploadTotal: number; downloadTotal: number;
  stream: StreamState;
  loaded: boolean;
  /** Freezes only `active`/`closed` for reading; collection continues underneath. */
  paused: boolean;
  /** connections opened + closed while paused */
  behind: number;
  behindOpened: number;
  /** time of the newest snapshot shown; use as "now" for ages so that pause freezes them too */
  at: number;
}
const empty: State = { active: [], closed: [], uploadTotal: 0, downloadTotal: 0, stream: 'connecting', loaded: false, paused: false, behind: 0, behindOpened: 0, at: 0 };
export const useConnections = create<State>()(() => empty);

let live = new Map<string, Conn>();
let closed: Conn[] = [];
let lastAt = 0;
/** time of the previous snapshot; unlike `lastAt` it survives a lost link */
let seenAt = 0;
let stop: (() => void) | undefined;
export const targetOf = (c: Connection) => c.metadata.host || c.metadata.sniffHost || cleanIp(c.metadata.destinationIP) || '–';

const LOOPBACK = /^(127\.|::1$)/;
const deviceOf = (c: Connection) => { if (c.metadata.type === 'Inner') return ''; const ip = cleanIp(c.metadata.sourceIP); return LOOPBACK.test(ip) ? '' : ip; };
/** COMPATIBLE is what an empty group falls back to: the core sends it directly. */
export function exitOf(chains: readonly string[]): string {
  const leaf = chains[0] ?? '';
  return leaf === 'DIRECT' || leaf === 'COMPATIBLE' ? 'DIRECT' : leaf === 'REJECT' || leaf === 'REJECT-DROP' ? 'REJECT' : chains.at(-1) ?? '';
}
const sameMeta = (a: Connection['metadata'], b: Connection['metadata']) => a.host === b.host && a.sniffHost === b.sniffHost && a.destinationIP === b.destinationIP;

export function ingest(s: ConnectionsSnapshot, now = Date.now()) {
  // The core sends once a second. A snapshot that arrives sooner was held up on the way and still covers a whole second.
  const dt = lastAt ? Math.max(1, (now - lastAt) / 1000) : 0;
  const first = lastAt === 0;
  lastAt = now;
  const seen = seenAt || now; seenAt = now;
  const next = new Map<string, Conn>();
  const deltas: { c: Conn; up: number; down: number }[] = [];
  let opened = 0;
  beginTick(now);
  for (const c of s.connections ?? []) {
    const old = live.get(c.id);
    // A connection first seen now: count its bytes only if we were watching when it opened.
    const up = old ? Math.max(0, c.upload - old.upload) : first ? 0 : c.upload;
    const down = old ? Math.max(0, c.download - old.download) : first ? 0 : c.download;
    let conn: Conn;
    if (old && sameMeta(old.metadata, c.metadata)) {
      // Idle connections keep their object, so memoised rows skip rendering.
      conn = !up && !down && !old.upSpeed && !old.downSpeed ? old
        : { ...old, upload: c.upload, download: c.download, upSpeed: dt ? up / dt : 0, downSpeed: dt ? down / dt : 0, lastData: up || down ? now : old.lastData };
    } else {
      const target = targetOf(c);
      conn = { ...c, upSpeed: dt ? up / dt : 0, downSpeed: dt ? down / dt : 0, target, site: siteOf(target), exit: exitOf(c.chains), device: deviceOf(c), startMs: Date.parse(c.start) || now, lastData: old && !up && !down ? old.lastData : now };
    }
    if (!old) opened++;
    next.set(c.id, conn);
    trackConn(conn, up, down, !old, now);
    if (up || down) deltas.push({ c: conn, up, down });
  }
  endTick();
  const gone: Conn[] = [];
  for (const [id, c] of live) if (!next.has(id)) gone.push({ ...c, upSpeed: 0, downSpeed: 0, closedAt: now });
  live = next;
  if (gone.length) closed = [...gone.reverse(), ...closed].slice(0, useSettings.getState().closedLimit);
  if (deltas.length) recordDeltas(deltas, now, seen);
  const totals = { uploadTotal: s.uploadTotal, downloadTotal: s.downloadTotal, loaded: true };
  if (useConnections.getState().paused) useConnections.setState((x) => ({ ...totals, behind: x.behind + gone.length + opened, behindOpened: x.behindOpened + opened }));
  else useConnections.setState({ ...totals, active: [...next.values()], closed, at: now });
}
export function setPaused(paused: boolean) { useConnections.setState(paused ? { paused, behind: 0, behindOpened: 0 } : { paused, behind: 0, behindOpened: 0, active: [...live.values()], closed, at: lastAt || Date.now() }); }
/** How many are open in the core now, also while the list is paused. */
export const openNow = () => live.size;
export function clearClosed() { closed = []; useConnections.setState({ closed: [] }); }
export const resetConnectionsForTest = () => { live = new Map(); closed = []; lastAt = seenAt = 0; resetDeviceStats(); useConnections.setState(empty); };

/** Close exactly these connections, a few at a time. Never uses the close-all call. Already closed ones count as done. */
export async function closeConnections(ids: readonly string[]): Promise<{ done: number; failed: number; error: string }> {
  const jobs = ids.filter((id) => live.has(id));
  let i = 0; let failed = 0; let error = ''; let dead = false;
  await Promise.all(Array.from({ length: Math.min(8, jobs.length) }, async () => {
    while (i < jobs.length && !dead) {
      try { await api.closeConnection(jobs[i++]!); } catch (e) {
        failed++; error = e instanceof Error ? e.message : String(e);
        // The core is unreachable: the rest would fail one by one after long timeouts.
        if (e instanceof ApiError && e.kind !== 'http') dead = true;
      }
    }
  }));
  failed += Math.max(0, jobs.length - i);
  return { done: ids.length - failed, failed, error };
}

registerStore({
  reset: () => { stop?.(); stop = undefined; resetConnectionsForTest(); },
  online: () => {
    stop?.();
    // After a gap the next delta covers unknown time: restart the baseline but keep closed history.
    lastAt = 0;
    // Parsing a snapshot of 3000 connections is already a long task on a phone. Taking it in as a separate task lets taps
    // and keys through in between. A message channel, unlike a timer, is not slowed down in a hidden tab.
    const queue: ConnectionsSnapshot[] = []; const ch = new MessageChannel();
    ch.port1.onmessage = () => { const s = queue.shift(); if (s) ingest(s); };
    const off = streams.connections((s) => { queue.push(s); ch.port2.postMessage(0); }, (stream) => { useConnections.setState({ stream }); if (stream === 'retrying') { queue.length = 0; lastAt = 0; } });
    stop = () => { off(); queue.length = 0; ch.port1.close(); };
  },
});
