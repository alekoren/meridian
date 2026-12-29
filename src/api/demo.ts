import { createMockCore, DEVICES, formatLog, logPasses, type MockCore } from '../../mock/data.mjs';
import { ApiError, type ErrorKind, type Query, type RequestOptions, type StreamState, type Transport } from './client';

export const RU = ['Телевизор в гостиной', 'Телевизор в спальне', 'Компьютер', 'Рабочий ноутбук', 'Семейный ноутбук', 'Телефон Ани', 'Телефон Олега', 'Детский телефон', 'Старый телефон', 'Планшет', 'Электронная книга', 'Игровая приставка', 'NAS', 'Медиасервер', 'Колонка', 'Робот-пылесос', 'Дверная камера', 'Принтер'];
/** Labels for the invented devices, so that the demo shows what naming does. A few stay unnamed on purpose. */
export const demoNames = (ru: boolean) => Object.fromEntries(DEVICES.slice(0, 15).map((d, i) => [d.ip, ru ? RU[i]! : d.name]));

/** The whole core simulated in the browser: used only by the demo build, never contacts anything. */
export class DemoTransport implements Transport {
  private core: MockCore = createMockCore({ connections: 90 });
  private timer = setInterval(() => { if (!this.core.isOffline()) this.core.tick(1); }, 1000);
  private stops = new Set<() => void>();
  constructor() { for (let i = 0; i < 40; i++) this.core.tick(1); }

  async request<T>(method: string, path: string, o: RequestOptions = {}): Promise<T> {
    const query: Record<string, string> = {};
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) query[k] = String(v);
    const job = this.core.handle({ method, path, query, body: o.body === undefined ? null : JSON.stringify(o.body) });
    const r = await (o.signal ? Promise.race([job, new Promise<never>((_, no) => { const f = () => no(new ApiError('aborted', 'Aborted')); if (o.signal!.aborted) f(); o.signal!.addEventListener('abort', f, { once: true }); })]) : job);
    if (r.networkError) throw new ApiError('network', 'Network error');
    if (r.status >= 400) { const kind: ErrorKind = r.status === 405 || (r.status === 404 && r.json === undefined) ? 'unsupported' : 'http'; throw new ApiError(kind, (r.json as { message?: string } | undefined)?.message ?? `HTTP ${r.status}`, r.status); }
    return (r.raw !== undefined ? JSON.parse(r.raw) : structuredClone(r.json)) as T;
  }
  stream<T>(path: string, query: Query, onMessage: (m: T) => void, onState?: (s: StreamState) => void) {
    const { core } = this;
    onState?.('open');
    const send = (x: unknown) => onMessage(structuredClone(x) as T);
    let off: () => void;
    if (path === '/logs') off = core.on('log', (e) => { if (logPasses(e.level, String(query.level ?? 'info'))) send(formatLog(e, query.format === 'structured')); });
    else { const value = () => (path === '/traffic' ? core.traffic() : path === '/memory' ? core.memory() : core.snapshot()); if (path === '/connections') queueMicrotask(() => send(value())); off = core.on('tick', () => send(value())); }
    this.stops.add(off);
    return () => { off(); this.stops.delete(off); };
  }
  dispose() { clearInterval(this.timer); this.stops.forEach((f) => f()); this.stops.clear(); }
}
