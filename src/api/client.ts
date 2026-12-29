import type { ConfigsPatch, Configs, ConnectionsSnapshot, DelayResponse, DisableRulesBody, DnsQueryResponse, GroupsResponse, LogLevel, MemoryMessage, Proxy, ProxiesResponse, ProxyProvidersResponse, RuleProvidersResponse, RulesResponse, StorageResponse, StructuredLogMessage, TrafficMessage, UpgradeChannel, VersionResponse } from './types';

export interface Backend { id: string; name: string; /** no trailing slash, e.g. http://192.168.1.1:9090 */ url: string; secret: string; demo?: boolean }

/** network = no response at all (core down, CORS or wrong address: a browser cannot tell them apart). */
export type ErrorKind = 'unauthorized' | 'network' | 'mixed' | 'timeout' | 'http' | 'unsupported' | 'aborted';
export class ApiError extends Error {
  constructor(readonly kind: ErrorKind, message: string, readonly status = 0) { super(message); this.name = 'ApiError'; }
}
export type Query = Record<string, string | number | boolean | undefined>;
export interface RequestOptions { query?: Query; body?: unknown; timeout?: number; signal?: AbortSignal }
export type StreamState = 'connecting' | 'open' | 'retrying';
export interface Transport {
  request<T>(method: string, path: string, o?: RequestOptions): Promise<T>;
  /** Auto-reconnecting stream; returns a disposer. */
  stream<T>(path: string, query: Query, onMessage: (m: T) => void, onState?: (s: StreamState) => void): () => void;
  reopenStreams?(): void;
  dispose(): void;
}

export const isMixedContent = (url: string) => typeof location !== 'undefined' && location.protocol === 'https:' && url.startsWith('http:') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url);
/** Set by the app from settings; kept here so the client has no store dependency. */
let pauseWhenHidden = () => false;
export const setPauseWhenHidden = (f: () => boolean) => { pauseWhenHidden = f; };
const qs = (q?: Query) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(q ?? {})) if (v !== undefined) p.set(k, String(v)); const s = p.toString(); return s ? `?${s}` : ''; };

/** Header values are bytes: a secret in Cyrillic must go out as UTF-8, otherwise fetch refuses it. */
export const bearer = (secret: string) => `Bearer ${String.fromCharCode(...new TextEncoder().encode(secret))}`;

export class HttpTransport implements Transport {
  private life = new AbortController();
  constructor(private backend: Backend) {}

  async request<T>(method: string, path: string, o: RequestOptions = {}): Promise<T> {
    if (isMixedContent(this.backend.url)) throw new ApiError('mixed', 'Mixed content');
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, o.timeout ?? 12_000);
    const abort = () => ctl.abort();
    for (const s of [this.life.signal, o.signal]) { if (s?.aborted) ctl.abort(); else s?.addEventListener('abort', abort); }
    try {
      const headers: Record<string, string> = {};
      if (this.backend.secret) headers.Authorization = bearer(this.backend.secret);
      if (o.body !== undefined) headers['Content-Type'] = 'application/json';
      const r = await fetch(this.backend.url + path + qs(o.query), { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      const text = await r.text();
      let data: unknown;
      try { data = text ? JSON.parse(text) : undefined; } catch { data = undefined; }
      if (!r.ok) {
        const message = (data as { message?: string } | undefined)?.message ?? `HTTP ${r.status}`;
        // chi answers unknown routes with a non-JSON 404/405: the core lacks this feature.
        const kind: ErrorKind = r.status === 401 ? 'unauthorized' : r.status === 405 || (r.status === 404 && data === undefined) ? 'unsupported' : 'http';
        throw new ApiError(kind, message, r.status);
      }
      if (text && data === undefined) throw new ApiError('http', 'Not a Mihomo API response', r.status);
      return data as T;
    } catch (e) {
      if (e instanceof ApiError) throw e;
      if (timedOut) throw new ApiError('timeout', 'Timeout');
      if (ctl.signal.aborted) throw new ApiError('aborted', 'Aborted');
      throw new ApiError('network', e instanceof Error ? e.message : 'Network error');
    } finally {
      clearTimeout(timer);
      for (const s of [this.life.signal, o.signal]) s?.removeEventListener('abort', abort);
    }
  }

  private reopeners = new Set<() => void>();
  stream<T>(path: string, query: Query, onMessage: (m: T) => void, onState?: (s: StreamState) => void) {
    let ws: WebSocket | null = null;
    let stopped = false;
    let tries = 0;
    let since = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const url = this.backend.url.replace(/^http/, 'ws') + path + qs({ ...query, token: this.backend.secret || undefined });
    const open = () => {
      if (stopped) return;
      clearTimeout(timer);
      onState?.(tries ? 'retrying' : 'connecting');
      since = Date.now();
      try { ws = new WebSocket(url); } catch { schedule(); return; }
      const me = ws;
      me.onopen = () => { if (me === ws) { tries = 0; onState?.('open'); } };
      me.onmessage = (e) => { if (me !== ws || stopped) return; let m: T; try { m = JSON.parse(e.data as string) as T; } catch { return; } onMessage(m); };
      me.onclose = () => { if (me === ws) { ws = null; schedule(); } };
    };
    const schedule = () => { if (stopped) return; onState?.('retrying'); timer = setTimeout(open, Math.min(15_000, 700 * 1.7 ** tries++) * (0.8 + Math.random() * 0.4)); };
    // Phones freeze sockets in the background: reconnect at once when the user returns.
    const wake = () => { if (document.visibilityState === 'visible' && !stopped && (!ws || ws.readyState > 1)) { tries = 0; open(); } };
    // A socket that is still connecting gets ten seconds: the browser itself may wait for minutes.
    const reopen = () => { if (stopped || !ws || ws.readyState > 1 || (ws.readyState === 0 && Date.now() - since < 10_000)) return; const w = ws; ws = null; tries = 0; w.close(); open(); };
    this.reopeners.add(reopen);
    let sleep: ReturnType<typeof setTimeout> | undefined;
    const hide = () => { clearTimeout(sleep); if (document.visibilityState === 'hidden' && pauseWhenHidden()) sleep = setTimeout(() => { if (document.visibilityState !== 'hidden' || stopped) return; clearTimeout(timer); const w = ws; ws = null; w?.close(); }, 60_000); };
    document.addEventListener('visibilitychange', hide);
    document.addEventListener('visibilitychange', wake); addEventListener('online', wake);
    const stop = () => { if (stopped) return; stopped = true; this.reopeners.delete(reopen); clearTimeout(timer); clearTimeout(sleep); document.removeEventListener('visibilitychange', hide); document.removeEventListener('visibilitychange', wake); removeEventListener('online', wake); this.life.signal.removeEventListener('abort', stop); const w = ws; ws = null; w?.close(); };
    this.life.signal.addEventListener('abort', stop);
    if (!this.life.signal.aborted && !isMixedContent(this.backend.url)) { hide(); open(); }
    return stop;
  }
  /** A network change or a sleeping phone can leave sockets that look open but never deliver: replace them. */
  reopenStreams() { for (const f of [...this.reopeners]) f(); }
  dispose() { this.life.abort(); }
}

let current: Transport | null = null;
export function setTransport(t: Transport | null) { current?.dispose(); current = t; }
export function transport(): Transport { if (!current) throw new ApiError('aborted', 'No backend'); return current; }
export const reopenStreams = () => current?.reopenStreams?.();

/** View-only mode: nothing but reads leaves the panel, whatever a screen or a running job tries. Silent like a cancelled request. */
let readOnly = () => false;
export const setReadOnly = (f: () => boolean) => { readOnly = f; };

const e = encodeURIComponent;
const rq = <T = void>(m: string, p: string, o?: RequestOptions) => { try { if (m !== 'GET' && readOnly()) throw new ApiError('aborted', 'View only'); return transport().request<T>(m, p, o); } catch (x) { return Promise.reject(x); } };
/** Every REST call the panel makes. Names must be raw: they are encoded here. */
export const api = {
  version: () => rq<VersionResponse>('GET', '/version', { timeout: 6000 }),
  configs: () => rq<Configs>('GET', '/configs'),
  /** Memory only: lost on restart. 204 does not prove success: re-read configs. */
  patchConfigs: (body: ConfigsPatch) => rq('PATCH', '/configs', { body, timeout: 20_000 }),
  /** {} = reload the current file; {payload} = apply text until restart. */
  putConfigs: (body: { path?: string; payload?: string }, force: boolean) => rq('PUT', '/configs', { query: { force }, body, timeout: 120_000 }),
  proxies: () => rq<ProxiesResponse>('GET', '/proxies', { timeout: 20_000 }),
  groups: () => rq<GroupsResponse>('GET', '/group'),
  proxy: (name: string) => rq<Proxy>('GET', `/proxies/${e(name)}`),
  proxyProviders: () => rq<ProxyProvidersResponse>('GET', '/providers/proxies', { timeout: 20_000 }),
  select: (group: string, name: string) => rq('PUT', `/proxies/${e(group)}`, { body: { name }, timeout: 15_000 }),
  /** return URLTest / Fallback to automatic */
  unfix: (group: string) => rq('DELETE', `/proxies/${e(group)}`),
  delay: (name: string, url: string, timeout: number, signal?: AbortSignal, expected?: string) => rq<DelayResponse>('GET', `/proxies/${e(name)}/delay`, { query: { url, timeout, expected }, timeout: timeout + 4000, signal }),
  providerNodeDelay: (provider: string, name: string, url: string, timeout: number, signal?: AbortSignal, expected?: string) => rq<DelayResponse>('GET', `/providers/proxies/${e(provider)}/${e(name)}/healthcheck`, { query: { url, timeout, expected }, timeout: timeout + 4000, signal }),
  updateProvider: (name: string) => rq('PUT', `/providers/proxies/${e(name)}`, { timeout: 90_000 }),
  ruleProviders: () => rq<RuleProvidersResponse>('GET', '/providers/rules'),
  updateRuleProvider: (name: string) => rq('PUT', `/providers/rules/${e(name)}`, { timeout: 90_000 }),
  rules: () => rq<RulesResponse>('GET', '/rules', { timeout: 20_000 }),
  disableRules: (body: DisableRulesBody) => rq('PATCH', '/rules/disable', { body }),
  closeConnection: (id: string) => rq('DELETE', `/connections/${e(id)}`),
  closeAllConnections: () => rq('DELETE', '/connections'),
  dnsQuery: (name: string, type: string) => rq<DnsQueryResponse>('GET', '/dns/query', { query: { name, type }, timeout: 8000 }),
  flushFakeIp: () => rq('POST', '/cache/fakeip/flush'),
  flushDns: () => rq('POST', '/cache/dns/flush'),
  updateGeo: () => rq('POST', '/configs/geo', { timeout: 180_000 }),
  restart: () => rq('POST', '/restart'),
  upgradeCore: (channel?: UpgradeChannel) => rq('POST', '/upgrade', { query: { channel }, timeout: 180_000 }),
  /** One shared key only; the core caps all storage at 1 MB. */
  storageGet: <T>(key: string) => rq<StorageResponse<T>>('GET', `/storage/${e(key)}`),
  storagePut: (key: string, value: unknown) => rq('PUT', `/storage/${e(key)}`, { body: value }),
};
export const streams = {
  traffic: (cb: (m: TrafficMessage) => void, st?: (s: StreamState) => void) => transport().stream('/traffic', {}, cb, st),
  memory: (cb: (m: MemoryMessage) => void) => transport().stream('/memory', {}, cb),
  connections: (cb: (m: ConnectionsSnapshot) => void, st?: (s: StreamState) => void) => transport().stream('/connections', { interval: 1000 }, cb, st),
  logs: (level: LogLevel, cb: (m: StructuredLogMessage) => void, st?: (s: StreamState) => void) => transport().stream('/logs', { level, format: 'structured' }, cb, st),
};
