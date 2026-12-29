import { useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { DnsQueryResponse } from '@/api/types';
import { useCanWrite } from '@/app/hooks';
import { getM, useM } from '@/i18n';
import { duration } from '@/lib/format';
import { Badge, Button, Card, Select, SettingRow, Skeleton, TextField } from '@/ui';
import { confirm, toast } from '@/ui/toast';
import { isFakeIp, queryName } from './explain';
import { m } from './words';

const TYPES = ['A', 'AAAA', 'CNAME', 'HTTPS', 'TXT', 'MX', 'NS', 'PTR'] as const; type Type = (typeof TYPES)[number];
const NAMES: Record<number, string> = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 65: 'HTTPS', 257: 'CAA' };
export function DnsTab() {
  const t = useM(m); const write = useCanWrite(); const [name, setName] = useState(''); const [type, setType] = useState<Type>('A'); const [bad, setBad] = useState(false); const [busy, setBusy] = useState(false); const [r, setR] = useState<{ q: string; data?: DnsQueryResponse; error?: string } | null>(null);
  const ask = async () => {
    const q = queryName(name, type); if (!q) { setBad(true); return; }
    setBusy(true);
    try { setR({ q: `${q}, ${type}`, data: await api.dnsQuery(q, type) }); } catch (e) { const s = e instanceof Error ? e.message : String(e); if (!(e instanceof ApiError && e.kind === 'aborted')) setR({ q: `${q}, ${type}`, error: e instanceof ApiError && e.kind === 'unsupported' ? t.dnsNone : /disabled/i.test(s) ? t.dnsOff : `${t.dnsFail}: ${s}` }); }
    setBusy(false);
  };
  const flush = async (f: () => Promise<unknown>) => { try { await f(); toast(getM(m).flushed, 'good'); } catch (e) { toast(getM(m).failed(e instanceof Error ? e.message : String(e)), 'bad'); } };
  const st = r?.data?.Status; const answers = r?.data?.Answer ?? [];
  const words = st === 0 ? (answers.length ? t.st0 : t.st0none) : st === 1 ? t.st1 : st === 2 ? t.st2 : st === 3 ? t.st3 : st === 5 ? t.st5 : t.stX(st ?? -1);
  return (
    <div className="dgn-result">
      <Card title={t.dnsTitle}>
        <form className="dgn-form" noValidate onSubmit={(e) => { e.preventDefault(); void ask(); }}>
          <TextField className="dgn-wide" label={t.dnsName} placeholder="example.com" value={name} onChange={(e) => { setName(e.target.value); setBad(false); }} error={bad ? t.dnsBad : undefined} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <div className="form-field dgn-type"><span className="dgn-label">{t.dnsType}</span><Select<Type> label={t.dnsType} value={type} onChange={setType} options={TYPES.map((x) => ({ value: x, label: x }))} /></div>
          <Button type="submit" variant="primary" busy={busy}>{t.dnsAsk}</Button>
        </form>
        <p className="form-hint">{t.dnsHint}</p>
        <div aria-live="polite">
          {busy && !r ? <div className="dgn-stack dgn-answer"><Skeleton h={18} w="50%" /><Skeleton h={18} w="70%" /></div> : r && <div className="dgn-answer">
            <p className="muted wrap-any">{r.q}</p>
            {r.error ? <p className="is-bad wrap-any">{r.error}</p> : <p className="dgn-big">{words}</p>}
            {answers.length > 0 && <ul className="dgn-recs">{answers.map((a, i) => <li key={i}><Badge>{NAMES[a.type] ?? a.type}</Badge><span className="mono wrap-any grow">{a.data}</span><span className="muted num">{t.ttl(duration(a.TTL * 1000))}</span></li>)}</ul>}
            {answers.some((a) => isFakeIp(a.data)) && <p className="form-hint">{t.fake}</p>}
          </div>}
        </div>
      </Card>
      {write && <Card title={t.caches}>
        <SettingRow label={t.flushDns} hint={t.flushDnsHint}><Button onClick={() => void flush(api.flushDns)}>{t.clearBtn}</Button></SettingRow>
        <SettingRow label={t.flushFake} hint={t.flushFakeHint}><Button onClick={async () => { if (await confirm({ title: t.flushFakeTitle, body: t.flushFakeBody, confirmLabel: t.clearBtn, danger: true })) await flush(api.flushFakeIp); }}>{t.clearBtn}</Button></SettingRow>
      </Card>}
    </div>
  );
}
