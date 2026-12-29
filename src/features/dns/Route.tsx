import { ArrowRight, Copy, Route as RouteIcon } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { api } from '@/api/client';
import { useDeviceName, usePolling } from '@/app/hooks';
import { href, useParam } from '@/app/router';
import { configLine, isBlock, typeMsgs } from '@/features/rules/meta';
import { common, useM } from '@/i18n';
import { compareIp, isIp, siteOf } from '@/lib/domain';
import { ago } from '@/lib/format';
import { type Conn, useConnections } from '@/stores/connections';
import { deviceIp, type Failure } from '@/stores/logParse';
import { type Route, routesOf, useFailures } from '@/stores/logs';
import { BUILTIN, chainOf, isGroup, memberReading, testUrlOf, useProxies } from '@/stores/proxies';
import { loadRules, useRules } from '@/stores/rules';
import { useSession } from '@/stores/session';
import { useSettings, useUi } from '@/stores/settings';
import { Badge, Button, Card, Empty, Latency, Select, Skeleton, TextField } from '@/ui';
import { copy } from '@/ui/toast';
import { isFakeIp, lookup, parseIp, parseTarget, ruleLine, type Verdict, walk } from './explain';
import { causeMsgs, m, whyMsgs } from './words';

/** Name shown to the user -> its addresses. */
function useDevices() {
  const name = useDeviceName(); const names = useSettings((s) => s.deviceNames);
  const seen = useConnections((s) => { const x = new Set<string>(); for (const c of s.active) if (c.device) x.add(c.device); return [...x].sort(compareIp).join(' '); });
  return useMemo(() => { const out = new Map<string, string[]>(); for (const ip of new Set([...seen.split(' ').filter(Boolean), ...Object.keys(names)])) { const n = name(ip); out.set(n, [...(out.get(n) ?? []), ip]); } return new Map([...out].sort((a, b) => Number(isIp(a[0])) - Number(isIp(b[0])) || a[0].localeCompare(b[0]))); }, [seen, names, name]);
}
/** Addresses as the core resolves them; asked once per host. */
function useIps(host: string, isAddress: boolean) {
  const [r, setR] = useState<{ host: string; ips: string[] | null } | null>(null);
  useEffect(() => {
    if (!host || isAddress) return; let on = true;
    (async () => {
      const ask = async (type: string, code: number) => ((await api.dnsQuery(host, type)).Answer ?? []).filter((a) => a.type === code).map((a) => a.data);
      const ips = await lookup(ask);
      if (on) setR({ host, ips });
    })();
    return () => { on = false; };
  }, [host, isAddress]);
  return isAddress ? { ready: true, ips: [host] } : { ready: r?.host === host, ips: r?.host === host ? r.ips : null };
}
const Path = ({ names }: { names: string[] }) => <span className="dgn-path">{names.map((n, i) => <span key={i}>{i > 0 && <ArrowRight size={13} aria-hidden />}<span className="wrap-any">{n}</span></span>)}</span>;
const RuleText = ({ type, payload, index }: { type: string; payload: string; index?: number }) => {
  const names = useM(typeMsgs) as Record<string, string>; const line = configLine({ type, payload, proxy: '' });
  return <a className="dgn-rule" href={href('rules', { q: line, all: '1' })}>{index != null && <span className="num">№ {index + 1} </span>}{names[type] ?? type}{payload && <> <span className="mono wrap-any">{payload}</span></>}</a>;
};
function useGoes() { const t = useM(m); return (target: string) => (isBlock(target) ? t.goesBlock : target === 'DIRECT' ? t.goesDirect : t.goes(target)); }

export function RouteTab() {
  const t = useM(m); const [host, setHost] = useParam('host'); const [device, setDevice] = useParam('device'); const [text, setText] = useState(host); const [bad, setBad] = useState(false); const [network, setNetwork] = useUi<'tcp' | 'udp'>('diagnostics.net', 'tcp');
  useEffect(() => { setText(host); setBad(false); }, [host]);
  const devices = useDevices(); const name = useDeviceName(); const chosen = device ? (devices.has(device) ? device : name(device)) : '';
  const target = useMemo(() => (host ? parseTarget(host) : null), [host]);
  const recent = useConnections((s) => { const x: string[] = []; for (let i = s.active.length - 1; i >= 0 && x.length < 6; i--) { const c = s.active[i]!; if (c.target !== '–' && !isIp(c.target) && c.target.length < 34 && !x.includes(c.target)) x.push(c.target); } return x.join(' '); });
  const [suggest, setSuggest] = useState(''); useEffect(() => { if (!suggest && recent) setSuggest(recent); }, [recent, suggest]);
  const submit = (v: string) => { if (!parseTarget(v)) { setBad(true); return; } setBad(false); setHost(v.trim()); };
  return (
    <>
      <form className="dgn-form" onSubmit={(e) => { e.preventDefault(); submit(text); }} noValidate>
        <TextField className="dgn-wide" label={t.address} placeholder={t.addressPh} value={text} onChange={(e) => { setText(e.target.value); setBad(false); }} error={bad || (host && !target && text === host) ? t.badAddress : undefined} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" enterKeyHint="go" />
        <div className="form-field"><span className="dgn-label">{t.device}</span><Select label={t.device} value={chosen} onChange={setDevice} options={[{ value: '', label: t.anyDevice }, ...[...devices.keys()].map((d) => ({ value: d, label: d })), ...(chosen && !devices.has(chosen) ? [{ value: chosen, label: chosen }] : [])]} /></div>
        <div className="form-field"><span className="dgn-label">{t.proto}</span><Select label={t.proto} value={network} onChange={setNetwork} options={[{ value: 'tcp', label: t.tcp }, { value: 'udp', label: t.udp }]} /></div>
        <Button type="submit" variant="primary">{t.check}</Button>
      </form>
      {target ? <Result key={target.host} target={target} network={network} device={chosen} ips={chosen ? devices.get(chosen) ?? [device] : null} />
        : <Empty icon={RouteIcon} title={t.routeTitle} action={suggest && <div className="dgn-chips" aria-label={t.recent}>{suggest.split(' ').map((h) => <button type="button" key={h} className="dgn-chip" onClick={() => setHost(h)}>{h}</button>)}</div>}>{t.routeEmpty}</Empty>}
    </>
  );
}

function Result({ target, network, device, ips: src }: { target: NonNullable<ReturnType<typeof parseTarget>>; network: 'tcp' | 'udp'; device: string; ips: string[] | null }) {
  const t = useM(m); const c = useM(common); const goes = useGoes();
  usePolling(() => void loadRules(), 60_000);
  const { rules, providers, loaded, error } = useRules(); const map = useProxies((s) => s.map); const mode = useSession((s) => s.configs?.mode)?.toLowerCase() ?? 'rule';
  const dns = useIps(target.host, target.ip); const srcKey = src?.join(' ') ?? '';
  // Counters tick on every reload, and that must not repeat the walk through 10 000 rules more often than the list itself changes.
  const verdict = useMemo(() => (mode !== 'rule' || !loaded || !dns.ready ? null : walk(rules, { host: target.ip ? '' : target.host, ips: dns.ips, port: target.port, network, src: srcKey ? srcKey.split(' ') : null, sets: new Map(providers.map((p) => [p.name, p])) }, map)), [mode, loaded, dns.ready, dns.ips, rules, providers, map, target, network, srcKey]);
  const ev = useEvidence(target.host, target.ip, src);
  const fake = target.ip && isFakeIp(target.host);
  // Rules may have changed since that connection. Names from `hosts:` are the exception: the panel cannot see that list, the connection can.
  const byRules = verdict?.certainty === 'exact' && !(!ev.logged && ev.exact && ev.conn?.metadata.dnsMode === 'hosts');
  const exit = mode === 'global' ? 'GLOBAL' : mode === 'direct' ? 'DIRECT' : byRules ? verdict.target : ev.logged ? ev.logged.group : ev.exact && ev.conn ? ev.conn.chains.at(-1) ?? 'DIRECT' : verdict?.target;
  return (
    <div className="dgn-result">
      <Card title={t.fact}><Fact ev={ev} host={target.host} /></Card>
      <Card title={t.byRules}>
        {mode !== 'rule' ? <p>{mode === 'global' ? t.modeGlobal : t.modeDirect}</p>
          : error && !loaded ? <div className="row"><span className="grow form-error">{t.rulesError}: {error}</span><Button onClick={() => void loadRules()}>{c.retry}</Button></div>
          : !verdict ? <div className="dgn-stack" aria-busy><Skeleton h={22} w="55%" /><Skeleton h={16} w="80%" /></div>
          : fake ? <div className="dgn-stack"><div className="dgn-verdict"><Badge tone="neutral">{t.unknown}</Badge></div><p>{t.fake}</p></div>
          : <VerdictView v={verdict} goes={goes} />}
        {verdict && !target.ip && !!dns.ips?.length && <p className="form-hint dgn-gap">{t.resolved(dns.ips.slice(0, 4).join(', '))}</p>}
      </Card>
      {exit && !isBlock(exit) && (mode !== 'rule' || ev.exact || verdict?.certainty !== 'unknown') && <Exit name={exit} />}
      {exit && !fake && <SendElsewhere target={target} device={device} ips={src} now={exit} />}
    </div>
  );
}
interface Evidence { conn?: Conn; exact: boolean; routes: number; failure?: Failure; logged?: Route }
function useEvidence(host: string, ip: boolean, src: string[] | null): Evidence {
  const active = useConnections((s) => s.active); const closed = useConnections((s) => s.closed); const failures = useFailures((s) => s.items); const key = src?.join(' ') ?? '';
  return useMemo(() => {
    const own = key ? new Set(key.split(' ')) : null; const site = ip ? '' : siteOf(host); let near: Conn | undefined; let conn: Conn | undefined; const routes = new Set<string>();
    for (const list of [active, closed]) for (const c of list) {
      if (own && !own.has(c.device)) continue;
      if (c.target === host || (ip && c.metadata.destinationIP === host)) { routes.add(`${c.rule}|${c.rulePayload}|${c.chains.at(-1) ?? ''}`); if (!conn || (!!conn.closedAt === !!c.closedAt && c.startMs > conn.startMs)) conn = c; }
      else if (site && c.site === site && (!near || (!near.closedAt === !c.closedAt && c.startMs > near.startMs))) near = c;
    }
    const failure = failures.find((f) => f.host === host && (!own || Object.keys(f.devices).some((d) => own.has(d))));
    // A finished request is newer evidence than an old connection, and the only one for requests shorter than a second.
    let logged = routesOf(host).find((r) => !own || own.has(r.src)); if (logged && conn && (!conn.closedAt || conn.startMs >= logged.at - 3000)) logged = undefined;
    return { conn: conn ?? (logged ? undefined : near), exact: !!conn || !!logged, routes: routes.size, failure, logged };
  }, [active, closed, failures, host, ip, key]);
}
function Fact({ ev, host }: { ev: Evidence; host: string }) {
  const t = useM(m); const causes = useM(causeMsgs); const goes = useGoes(); const name = useDeviceName(); const { logged, failure } = ev; const conn = logged ? undefined : ev.conn; const seen = logged?.at ?? conn?.startMs ?? 0;
  const showFailure = failure && (!ev.exact || failure.last > seen);
  if (!conn && !failure && !logged) return <p className="muted">{t.factNone}</p>;
  return (
    <div className="dgn-stack">
      {showFailure && <div className="dgn-fact">
        <p className={failure.blocked ? 'dgn-big' : 'dgn-big is-bad'}>{causes[failure.cause]}</p>
        <Facts rows={[[t.attempt(ago(failure.last)), Object.keys(failure.devices).map((d) => name(deviceIp(d))).slice(0, 3).join(', ')], [t.byRule, failure.rule ? <RuleText type={failure.rule} payload={failure.payload} /> : t.noRule], [t.through, <Path key="p" names={[failure.group]} />]]} />
      </div>}
      {logged && <div className="dgn-fact">
        <p className="dgn-big">{goes(logged.node === 'DIRECT' ? 'DIRECT' : logged.group)}</p>
        <Facts rows={[[t.byRule, logged.rule ? <RuleText type={logged.rule} payload={logged.payload} /> : t.noRule], [t.through, <Path key="p" names={[...new Set([logged.group, logged.node])]} />], [t.device, `${name(deviceIp(logged.src))}, ${t.request(ago(logged.at))}`]]} />
      </div>}
      {conn && <div className="dgn-fact">
        {!ev.exact && <p className="muted wrap-any">{t.sameSite(conn.target)}</p>}
        <p className="dgn-big">{goes(conn.exit === 'REJECT' ? 'REJECT' : conn.exit)}</p>
        <Facts rows={[[t.byRule, conn.rule ? <RuleText type={conn.rule} payload={conn.rulePayload} /> : t.noRule], [t.through, <Path key="p" names={[...conn.chains].reverse()} />], [t.device, `${name(conn.device)}, ${conn.closedAt ? t.closedAt(ago(conn.closedAt)) : t.live}`]]} />
        {ev.routes > 1 && <p className="form-hint">{t.otherRoutes(ev.routes - 1)}</p>}
        <a className="dgn-link" href={href('connections', { host: ev.exact ? host : conn.target, tab: conn.closedAt ? 'closed' : undefined })}>{t.showConns}</a>
      </div>}
    </div>
  );
}
const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="dgn-facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;

function VerdictView({ v, goes }: { v: Verdict; goes: (t: string) => string }) {
  const t = useM(m); const why = useM(whyMsgs); const [all, setAll] = useState(false);
  const list = v.sameTarget ? [] : v.doubts.filter((d) => d.rule.proxy !== v.target || d.rule.type === 'SubRules'); const shown = all ? list.slice(0, 200) : list.slice(0, 5);
  const unknown = v.certainty === 'unknown';
  return (
    <div className="dgn-stack">
      <div className="dgn-verdict"><Badge tone={v.certainty === 'exact' ? 'good' : v.certainty === 'probable' ? 'fair' : 'neutral'}>{t[v.certainty]}</Badge>{!unknown && <p className="dgn-big">{goes(v.target)}</p>}</div>
      {unknown && <p>{t.ifNone} <b>{goes(v.target).toLowerCase().replace(v.target.toLowerCase(), v.target)}</b></p>}
      <p>{v.rule ? <>{unknown ? t.byRule : t.willMatch(v.rule.index + 1)}: <RuleText type={v.rule.type} payload={v.rule.payload} index={unknown ? v.rule.index : undefined} /></> : t.noMatch}{!unknown && list.length > 0 && <>, {t.ifNot}</>}</p>
      {v.sameTarget && <p className="form-hint">{t.same}</p>}
      {list.length > 0 && <ul className="dgn-doubts">{shown.map(({ rule, why: w }) => <li key={rule.index}><RuleText type={rule.type} payload={rule.payload} index={rule.index} /> <span className="muted">→ {rule.proxy}</span><small>{why[w]}</small></li>)}</ul>}
      {list.length > shown.length && !all && <Button className="dgn-start" variant="ghost" onClick={() => setAll(true)}>{t.moreRules(list.length - shown.length)}</Button>}
      {v.passed.map((p) => <p key={p.rule.index} className="form-hint"><RuleText type={p.rule.type} payload={p.rule.payload} index={p.rule.index} /> {p.why === 'pass' ? t.passedPass : t.passedUdp}</p>)}
    </div>
  );
}
function Exit({ name }: { name: string }) {
  const t = useM(m); const map = useProxies((s) => s.map); const nodes = useProxies((s) => s.nodes); const index = useProxies((s) => s.index); const chain = chainOf(map, name); const balance = map[chain.at(-1)!]?.type === 'LoadBalance';
  return (
    <Card title={t.exit}>
      <ol className="dgn-chain">{chain.map((n, i) => <li key={n}>{isGroup(map[n]) ? <a className="grow wrap-any" href={href('proxies', { group: n })}>{n}</a> : <span className="grow wrap-any">{n === 'DIRECT' ? t.direct : n}</span>}{i === chain.length - 1 && !balance && !BUILTIN.has(n) && <Latency ms={memberReading({ nodes, index }, chain[i - 1] ?? n, testUrlOf(map[chain[i - 1] ?? ''])).ms} />}</li>)}</ol>
      {balance && <p className="form-hint dgn-gap">{t.balance}</p>}
    </Card>
  );
}
function SendElsewhere({ target, device, ips, now }: { target: { host: string; ip: boolean }; device: string; ips: string[] | null; now: string }) {
  const t = useM(m); const groups = useProxies((s) => s.groups); const site = target.ip ? '' : siteOf(target.host);
  const options = [...groups.filter((g) => g !== 'GLOBAL' && !g.includes(',')), 'DIRECT', 'REJECT']; const [to, setTo] = useState(''); const [whole, setWhole] = useState(true); const [own, setOwn] = useState(false);
  const pick = to || options.find((o) => o !== now)!; const line = ruleLine({ host: target.host, ip: target.ip, site: whole ? site : undefined, devices: own && ips?.every(parseIp) ? ips : undefined, target: pick });
  return (
    <Card title={t.send}>
      <div className="dgn-form dgn-send">
        {!target.ip && <div className="form-field"><span className="dgn-label">{t.scope}</span><Select label={t.scope} value={whole ? '1' : '0'} onChange={(v) => setWhole(v === '1')} options={[{ value: '1', label: `${t.whole}: ${site}` }, { value: '0', label: `${t.only}: ${target.host}` }]} /></div>}
        <div className="form-field"><span className="dgn-label">{t.to}</span><Select label={t.to} value={pick} onChange={setTo} options={options.map((o) => ({ value: o, label: o === 'DIRECT' ? t.direct : o === 'REJECT' ? t.block : o }))} /></div>
      </div>
      {device && ips?.every(parseIp) && <label className="dgn-check"><input type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} />{t.onlyDevice(device)}</label>}
      <pre className="dgn-code mono">{line}</pre>
      <div className="dgn-foot"><p className="form-hint grow">{t.ruleHint}</p><Button icon={Copy} onClick={() => void copy(line)}>{t.copyRule}</Button></div>
    </Card>
  );
}
