import { useEffect, useRef, useState } from 'react';
import { useDeviceName } from '@/app/hooks';
import { useM } from '@/i18n';
import { clock } from '@/lib/format';
import { useConnections } from '@/stores/connections';
import { useSettings } from '@/stores/settings';
import { Button, Card, Select } from '@/ui';
import { copy } from '@/ui/toast';
import { ovw } from './messages';

/** Both allow requests from any page. Nothing is contacted before the button is pressed. */
const SITES = { 'www.cloudflare.com': { url: 'https://www.cloudflare.com/cdn-cgi/trace', read: (s: string) => ({ ip: /^ip=(.+)$/m.exec(s)?.[1], loc: /^loc=(\w\w)$/m.exec(s)?.[1] }) }, 'api.ipify.org': { url: 'https://api.ipify.org?format=json', read: (s: string) => ({ ip: (JSON.parse(s) as { ip?: string }).ip, loc: undefined }) } } as const;
type Host = keyof typeof SITES;
interface Result { host: Host; ip?: string; country?: string; at: number; route?: { device: string; chain: string } | null }
export function IpCheck() {
  const t = useM(ovw); const device = useDeviceName(); const lang = useSettings((s) => s.lang); const [host, setHost] = useState<Host>('www.cloudflare.com'); const [busy, setBusy] = useState(false); const [res, setRes] = useState<Result | null>(null); const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async () => {
    setBusy(true); const find = () => useConnections.getState().active.filter((c) => c.metadata.host === host || c.metadata.sniffHost === host); const before = new Map(find().map((c) => [c.id, c.upload + c.download])); const at = Date.now();
    let r: Result = { host, at };
    try {
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 10_000); const text = await fetch(SITES[host].url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal }).then((x) => x.text()).finally(() => clearTimeout(timer)); const v = SITES[host].read(text);
      let country = v.loc; try { if (v.loc) country = new Intl.DisplayNames([lang], { type: 'region' }).of(v.loc); } catch { /* the code is enough */ } r = { ...r, ip: v.ip, country };
    } catch { /* shown as "did not answer" */ }
    if (!alive.current) return; setRes(r); setBusy(false); if (!r.ip) return;
    // The core reports connections once a second.
    for (let i = 0; i < 5; i++) { await new Promise((ok) => setTimeout(ok, 700)); if (!alive.current) return; const list = find();
      // The browser may reuse a connection: then no new one appears, but the old one grows. A new one is the better proof, so it gets one more snapshot to show up.
      const c = list.find((x) => !before.has(x.id)) ?? (i ? list.find((x) => x.upload + x.download > before.get(x.id)!) : undefined);
      if (c || i === 4) { setRes((cur) => (cur?.at === at ? { ...cur, route: c ? { device: device(c.device), chain: [...c.chains].reverse().map((n) => (n === 'DIRECT' ? t.directly : n)).join(' → ') } : null } : cur)); return; } }
  };
  return (
    <Card title={t.ip}>
      <div className="ovw-ipbox">
        <div className="ovw-ipres" aria-live="polite">
          {res && (res.ip ? <><button type="button" className="ovw-ipval mono wrap-any" onClick={() => void copy(res.ip!)}>{res.ip}</button><span className="muted">{[res.country, clock(res.at)].filter(Boolean).join(', ')}</span><p>{res.route ? t.ipRoute(res.route.device, res.route.chain) : res.route === null ? t.ipNoRoute : t.ipLooking}</p><p className="muted">{t.ipNote(res.host)}</p></> : <p>{t.ipFail(res.host)}</p>)}
          {(!res || res.host !== host) && <p className="muted">{t.ipAsk(host)}</p>}
        </div>
        <div className="ovw-ipact"><Select label={t.ipSite} value={host} onChange={setHost} options={(Object.keys(SITES) as Host[]).map((h) => ({ value: h, label: h }))} /><Button busy={busy} onClick={() => void run()}>{res?.host === host ? t.ipAgain : t.ipBtn}</Button></div>
      </div>
    </Card>
  );
}
