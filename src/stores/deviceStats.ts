/**
 * Per-address totals collected while the panel is open. The core has no such statistics.
 * Data lives in plain mutable maps (cheap at 3000 connections/s); `useDeviceStats` only carries a tick that tells React to re-read them.
 */
import { create } from 'zustand';
import type { Conn } from './connections';

export const DEVICE_POINTS = 300;
const MAX_PAIRS = 600; const KEEP_PAIRS = 400;
export interface ExitStat { up: number; down: number; count: number }
/** One site through one exit. `exit`: DIRECT, REJECT or the outermost group. */
export interface PairStat extends ExitStat { site: string; exit: string; last: number; rule: string }
export interface DeviceStat {
  ip: string; up: number; down: number; count: number; active: number; upSpeed: number; downSpeed: number;
  firstSeen: number; lastSeen: number; exits: Map<string, ExitStat>; pairs: Map<string, PairStat>;
  /** the least used sites were dropped to save memory */
  trimmed: boolean; upRing: Float64Array; downRing: Float64Array;
}
export const useDeviceStats = create<{ tick: number; since: number }>()(() => ({ tick: 0, since: 0 }));
const stats = new Map<string, DeviceStat>();
const times = new Float64Array(DEVICE_POINTS);
let ticks = 0;
export const deviceStats = (): ReadonlyMap<string, DeviceStat> => stats;

export function beginTick(now: number) {
  times[ticks % DEVICE_POINTS] = now;
  for (const s of stats.values()) { s.active = 0; s.upSpeed = 0; s.downSpeed = 0; }
}
export function trackConn(c: Conn, up: number, down: number, isNew: boolean, now: number) {
  let s = stats.get(c.device);
  if (!s) stats.set(c.device, (s = { ip: c.device, up: 0, down: 0, count: 0, active: 0, upSpeed: 0, downSpeed: 0, firstSeen: now, lastSeen: now, exits: new Map(), pairs: new Map(), trimmed: false, upRing: new Float64Array(DEVICE_POINTS), downRing: new Float64Array(DEVICE_POINTS) }));
  s.active++; s.upSpeed += c.upSpeed; s.downSpeed += c.downSpeed; s.lastSeen = now;
  if (!isNew && !up && !down) return;
  const n = isNew ? 1 : 0;
  s.up += up; s.down += down; s.count += n;
  let e = s.exits.get(c.exit); if (!e) s.exits.set(c.exit, (e = { up: 0, down: 0, count: 0 }));
  e.up += up; e.down += down; e.count += n;
  const key = `${c.site}\n${c.exit}`;
  let p = s.pairs.get(key);
  if (!p) { if (s.pairs.size >= MAX_PAIRS) trim(s); s.pairs.set(key, (p = { site: c.site, exit: c.exit, up: 0, down: 0, count: 0, last: now, rule: '' })); }
  p.up += up; p.down += down; p.count += n; p.last = now; if (n || !p.rule) p.rule = c.rulePayload ? `${c.rule},${c.rulePayload}` : c.rule;
}
export function endTick() {
  const i = ticks % DEVICE_POINTS;
  for (const s of stats.values()) { s.upRing[i] = s.upSpeed; s.downRing[i] = s.downSpeed; }
  ticks++;
  useDeviceStats.setState((x) => ({ tick: ticks, since: x.since || times[i]! }));
}
function trim(s: DeviceStat) {
  const keep = [...s.pairs].sort((a, b) => b[1].up + b[1].down - a[1].up - a[1].down || b[1].last - a[1].last).slice(0, KEEP_PAIRS);
  s.pairs = new Map(keep); s.trimmed = true;
}
/** Speed samples of several addresses added together, oldest first. */
export function speedSeries(ips: readonly string[]): { times: number[]; up: number[]; down: number[] } {
  const n = Math.min(ticks, DEVICE_POINTS); const list = ips.map((ip) => stats.get(ip)).filter((s) => !!s);
  const out = { times: new Array<number>(n), up: new Array<number>(n), down: new Array<number>(n) };
  for (let k = 0; k < n; k++) {
    const i = (ticks - n + k) % DEVICE_POINTS; let u = 0; let d = 0;
    for (const s of list) { u += s.upRing[i]!; d += s.downRing[i]!; }
    out.times[k] = times[i]!; out.up[k] = u; out.down[k] = d;
  }
  return out;
}
export function resetDeviceStats() { stats.clear(); times.fill(0); ticks = 0; useDeviceStats.setState({ tick: 0, since: 0 }); }
