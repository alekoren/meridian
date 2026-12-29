import { Copy, ListPlus } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useCanWrite, useDeviceName } from '@/app/hooks';
import { href, navigate, type Route } from '@/app/router';
import { deviceParam } from '@/features/devices/model';
import { common, useM } from '@/i18n';
import { cleanIp } from '@/lib/domain';
import { bytes, copyText, dateTime, duration, clock, speed } from '@/lib/format';
import { type Conn, useConnections } from '@/stores/connections';
import { BUILTIN, useProxies } from '@/stores/proxies';
import { useSettings } from '@/stores/settings';
import { Button, KeyValues, Select, Sheet, Switch } from '@/ui';
import { TimeChart } from '@/ui/charts';
import { toast } from '@/ui/toast';
import { idleFor, rawConn, resolvedLate, RULE_KINDS, type RuleKind, rulePayloadFor, yamlRule } from './model';
import { m } from './messages';

const POINTS = 180;
/** Speed samples from the moment the card was opened. */
function useSamples(c: Conn | null) {
  const at = useConnections((s) => s.at);
  const ref = useRef<{ id: string; at: number; times: number[]; up: number[]; down: number[] }>({ id: '', at: 0, times: [], up: [], down: [] });
  if (c && ref.current.id !== c.id) ref.current = { id: c.id, at: 0, times: [], up: [], down: [] };
  const r = ref.current;
  if (c && at !== r.at) { r.at = at; r.times = [...r.times, at].slice(-POINTS); r.up = [...r.up, c.upSpeed].slice(-POINTS); r.down = [...r.down, c.downSpeed].slice(-POINTS); }
  return r;
}
async function copy(text: string, ok: string, bad: string) { if (await copyText(text)) toast(ok, 'good'); else toast(bad, 'bad'); }

export function Detail({ conn, onDismiss, onCloseConn }: { conn: Conn | null; onDismiss: () => void; onCloseConn: (c: Conn) => void }) {
  const t = useM(m); const c0 = useM(common); const nameOf = useDeviceName(); const canWrite = useCanWrite(); const now = useConnections((s) => s.at); const ru = useSettings((s) => s.lang) === 'ru';
  const [rule, setRule] = useState(false);
  const s = useSamples(conn);
  useEffect(() => { setRule(false); }, [conn?.id]);
  if (!conn) return null;
  const md = conn.metadata; const chain = [...conn.chains].reverse(); const providers = [...new Set(conn.providerChains?.filter(Boolean) ?? [])];
  const link = (route: Route, params: Record<string, string>, text: ReactNode) => <a href={href(route, params)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); onDismiss(); navigate(route, params); }}>{text}</a>;
  const dst = cleanIp(md.destinationIP); const idle = idleFor(conn, now); const name = nameOf(conn.device);
  const group = (n: string) => (BUILTIN.has(n) ? <span className="mono">{n}</span> : link('proxies', { group: conn.chains.length > 1 && n === conn.chains[0] ? conn.chains[1]! : n }, n));
  return (
    <Sheet open onClose={onDismiss} title={conn.target} subtitle={conn.closedAt ? t.wasClosed : `${name} · ${md.network.toUpperCase()}`} footer={<>
      <Button icon={ListPlus} onClick={() => setRule(true)}>{t.makeRule}</Button>
      {canWrite && !conn.closedAt && <Button variant="danger" onClick={() => onCloseConn(conn)}>{t.closeOne}</Button>}</>}>
      <div className="con-links">{link('diagnostics', { host: conn.target, device: deviceParam(conn.device) }, t.why)}{link('connections', { host: conn.site }, t.onlySite)}{link('connections', { device: deviceParam(conn.device) }, t.onlyDevice)}{link('devices', { ip: deviceParam(conn.device) }, t.devicePage)}</div>
      <h3 className="con-h">{t.traffic}</h3>
      <div className="con-now num"><div><span className="muted"><i className="con-d">↓</i> {t.downloaded}</span><b>{bytes(conn.download)}</b><span>{speed(conn.downSpeed)}</span></div><div><span className="muted"><i className="con-u">↑</i> {t.uploaded}</span><b>{bytes(conn.upload)}</b><span>{speed(conn.upSpeed)}</span></div></div>
      {!conn.closedAt && (s.times.length > 1 ? <TimeChart label={t.chart} times={s.times} height={130} format={speed} series={[{ name: c0.downloadTraffic, color: 'var(--c1)', values: s.down }, { name: c0.upload, color: 'var(--c2)', values: s.up }]} /> : <div className="con-wait muted">{t.chartWait}</div>)}
      {!conn.closedAt && <p className="form-hint">{t.chart}</p>}
      <h3 className="con-h">{t.who}</h3>
      <KeyValues items={[[t.device, name], [t.source, md.sourceIP && <span className="mono">{hostPort(cleanIp(md.sourceIP), md.sourcePort)}</span>], [t.process, md.process && <>{md.process}{md.processPath && <div className="muted mono">{md.processPath}</div>}</>], [t.user, md.inboundUser]]} />
      <h3 className="con-h">{t.where}</h3>
      <KeyValues items={[[t.domain, md.host], [t.sniffed, md.sniffHost !== md.host && md.sniffHost], [t.ip, dst && <span className="mono">{dst}</span>], [t.port, md.destinationPort], [t.geo, md.destinationGeoIP?.join(', ').toUpperCase()], [t.asn, md.destinationIPASN]]} />
      <h3 className="con-h">{t.how}</h3>
      <KeyValues items={[
        [t.rule, conn.rule ? <>{conn.rule} {conn.rulePayload}<div>{link('rules', { q: conn.rulePayload || conn.rule, all: '1' }, t.openRule)}</div></> : t.noRuleText],
        [t.path, <ol className="con-path">{chain.map((n, i) => <li key={i}>{group(n)}</li>)}</ol>],
        [t.provider, providers.join(', ')], [t.nodeAddr, md.remoteDestination && md.remoteDestination !== dst && <span className="mono">{md.remoteDestination}</span>]]} />
      <h3 className="con-h">{t.when}</h3>
      <KeyValues items={[[t.opened, dateTime(conn.startMs)], [conn.closedAt ? t.lasted : t.open, duration((conn.closedAt ?? now) - conn.startMs)], [t.closedAt, conn.closedAt && clock(conn.closedAt)], [t.lastData, !conn.closedAt && (idle < 2000 ? t.justNow : conn.download + conn.upload > 0 ? t.lastDataSince(duration(idle)) : '')]]} />
      <h3 className="con-h">{t.tech}</h3>
      <KeyValues items={[[t.inbound, [md.type, md.inboundName, md.inboundPort && md.inboundPort !== '0' && `:${md.inboundPort}`].filter(Boolean).join(' ')], [t.dns, md.dnsMode], ['DSCP', md.dscp ? String(md.dscp) : ''], [t.id, <span className="mono">{conn.id}</span>]]} />
      <Button icon={Copy} onClick={() => void copy(JSON.stringify(rawConn(conn), null, 2), t.copied, t.copyFail)}>{t.copyJson}</Button>
      <RuleSheet key={String(ru)} open={rule} conn={conn} onClose={() => setRule(false)} />
    </Sheet>
  );
}
const hostPort = (ip: string, port: string) => (!port || port === '0' ? ip : ip.includes(':') ? `[${ip}]:${port}` : `${ip}:${port}`);

function RuleSheet({ open, conn, onClose }: { open: boolean; conn: Conn; onClose: () => void }) {
  const t = useM(m); const groups = useProxies((s) => s.groups);
  const kinds = useMemo(() => RULE_KINDS.map((k) => ({ k, v: rulePayloadFor(conn, k) })).filter((x) => x.v), [conn.metadata]); // eslint-disable-line
  const [kind, setKind] = useState<RuleKind | null>(null); const [target, setTarget] = useState(''); const [only, setOnly] = useState(false);
  const cur = kinds.find((x) => x.k === kind) ?? kinds[0];
  // A comma would split the rule in the wrong place, so such names cannot be used in rules at all.
  const targets = useMemo(() => [...new Set([...groups.filter((g) => g !== 'GLOBAL' && !g.includes(',')), 'DIRECT', 'REJECT'])], [groups]);
  const to = targets.includes(target) ? target : targets.includes(conn.exit) ? conn.exit : targets[0]!;
  const names: Record<RuleKind, string> = { 'DOMAIN-SUFFIX': t.k_suffix, DOMAIN: t.k_domain, 'IP-CIDR': t.k_ip, 'SRC-IP-CIDR': t.k_src, 'PROCESS-NAME': t.k_proc };
  const src = rulePayloadFor(conn, 'SRC-IP-CIDR'); const canLimit = !!src && !!cur && cur.k !== 'SRC-IP-CIDR';
  const line = cur ? yamlRule(cur.k, cur.v, to, only && canLimit ? src : '') : '';
  return (
    <Sheet open={open} onClose={onClose} title={t.ruleTitle} subtitle={conn.target} size="dialog" footer={cur && <Button variant="primary" icon={Copy} onClick={() => void copy(line, t.copied, t.copyFail)}>{t.copyRule}</Button>}>
      {!cur ? <p className="muted">{t.ruleNone}</p> : <div className="con-rule">
        <fieldset><legend>{t.ruleWhat}</legend>{kinds.map(({ k, v }) => <label key={k} className="con-kind"><input type="radio" name="con-kind" checked={k === cur.k} onChange={() => setKind(k)} /><span className="grow"><span>{names[k]}</span><span className="muted mono wrap-any">{k}, {v}</span></span></label>)}</fieldset>
        {cur.k === 'DOMAIN-SUFFIX' && <p className="form-hint">{t.ruleSuffixHint}</p>}{cur.k === 'SRC-IP-CIDR' && <p className="form-hint">{t.ruleSrcHint}</p>}
        <div className="form-field"><label>{t.ruleTo}</label><Select label={t.ruleTo} value={to} onChange={setTarget} options={targets.map((g) => ({ value: g, label: g === 'DIRECT' ? `${t.direct} (DIRECT)` : g === 'REJECT' ? `${t.rejected} (REJECT)` : g }))} /></div>
        {canLimit && <div className="row"><div className="grow"><div>{t.onlyThisDevice}</div><p className="form-hint">{t.onlyThisDeviceHint(conn.device)}</p></div><Switch checked={only} onChange={setOnly} label={t.onlyThisDevice} /></div>}
        <pre className="con-yaml mono wrap-any" tabIndex={0}>{line}</pre>
        <p className="form-hint">{cur.k === 'IP-CIDR' && resolvedLate(conn) ? t.ruleIpHint : t.ruleHint}</p>
      </div>}
    </Sheet>
  );
}
