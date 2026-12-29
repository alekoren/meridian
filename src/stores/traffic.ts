import { create } from 'zustand';
import { streams } from '@/api/client';
import { onTraffic, registerStore } from './session';

export const TRAFFIC_POINTS = 600;
interface State { times: number[]; up: number[]; down: number[]; memory: number[]; /** latest values */ now: { up: number; down: number; memory: number }; total: { up: number; down: number } | null }
const empty: State = { times: [], up: [], down: [], memory: [], now: { up: 0, down: 0, memory: 0 }, total: null };
/** Ten minutes of one-second samples; take `.slice(-60)` for the last minute. */
export const useTraffic = create<State>()(() => empty);
let mem = 0; let stop: (() => void) | undefined;
const push = (a: number[], v: number) => (a.length >= TRAFFIC_POINTS ? [...a.slice(1), v] : [...a, v]);
/** The charts cannot draw anything else. */
const num = (v: unknown) => (Number.isFinite(v) ? (v as number) : 0);
onTraffic((m) => useTraffic.setState((s) => ({ times: push(s.times, Date.now()), up: push(s.up, num(m.up)), down: push(s.down, num(m.down)), memory: push(s.memory, mem), now: { up: num(m.up), down: num(m.down), memory: mem }, total: m.upTotal != null && m.downTotal != null ? { up: m.upTotal, down: m.downTotal } : s.total })));
registerStore({ reset: () => { stop?.(); stop = undefined; mem = 0; useTraffic.setState(empty); }, online: () => { stop?.(); stop = streams.memory((m) => { if (m.inuse) mem = m.inuse; }); } });
