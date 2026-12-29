import { useState } from 'react';
import { common, useM } from '@/i18n';
import { compareIp } from '@/lib/domain';
import { deviceStats } from '@/stores/deviceStats';
import { useSettings } from '@/stores/settings';
import { Button, Select, Sheet, TextField } from '@/ui';
import { toast } from '@/ui/toast';
import { m } from './messages';
import { type Device, likelyOwner } from './model';

/** One name for one or more addresses. */
export function NameForm({ device, onClose }: { device: Device; onClose: () => void }) {
  const t = useM(m); const c = useM(common); const names = useSettings((s) => s.deviceNames); const setName = useSettings((s) => s.setDeviceName);
  const [name, set] = useState(device.named ? device.name : ''); const [ips, setIps] = useState(device.ips); const [on, setOn] = useState<ReadonlySet<string>>(new Set(device.ips));
  const [free] = useState(() => [...deviceStats().keys()].filter((ip) => ip && !names[ip] && !device.ips.includes(ip)).sort(compareIp));
  const rest = free.filter((ip) => !ips.includes(ip)); const clean = name.trim();
  const merges = clean && clean !== device.name && Object.values(names).includes(clean);
  const save = () => { for (const ip of ips) { const v = on.has(ip) ? clean : ''; if ((names[ip] ?? '') !== v) setName(ip, v); } onClose(); };
  return (
    <Sheet open onClose={onClose} title={t.formTitle} size="dialog" footer={<><Button onClick={onClose}>{c.cancel}</Button><Button variant="primary" onClick={save} disabled={!on.size || (!clean && !device.named)}>{c.save}</Button></>}>
      <form className="dev-form" onSubmit={(e) => { e.preventDefault(); if (on.size && (clean || device.named)) save(); }}>
        <TextField label={t.label} value={name} maxLength={60} autoFocus placeholder={t.placeholder} onChange={(e) => set(e.target.value)} hint={merges ? t.willMerge(clean) : !clean && device.named ? t.clearName : undefined} />
        <fieldset><legend>{t.addrOf}</legend>{ips.map((ip) => <label key={ip} className="dev-check"><input type="checkbox" checked={on.has(ip)} onChange={() => setOn((s) => { const n = new Set(s); if (!n.delete(ip)) n.add(ip); return n; })} /><span className="mono wrap-any">{ip}</span></label>)}</fieldset>
        {rest.length > 0 && <Select label={t.addAddr} value="" onChange={(ip) => { if (ip) { setIps([...ips, ip]); setOn(new Set([...on, ip])); } }} options={[{ value: '', label: t.addAddr }, ...rest.map((ip) => ({ value: ip, label: ip }))]} />}
        <p className="form-hint">{t.formHint}</p>
      </form>
    </Sheet>
  );
}
/** An unnamed IPv6 address is usually one more address of a device that is already known. */
export function AttachForm({ device, onClose, onNew }: { device: Device; onClose: () => void; onNew: () => void }) {
  const t = useM(m); const names = useSettings((s) => s.deviceNames); const setName = useSettings((s) => s.setDeviceName);
  const ip = device.ips[0]!; const likely = likelyOwner(ip, names); const list = [...new Set(Object.values(names))].sort((a, b) => Number(b === likely) - Number(a === likely) || a.localeCompare(b));
  return (
    <Sheet open onClose={onClose} title={t.attachTitle} subtitle={<span className="mono">{ip}</span>} size="dialog" footer={<Button onClick={onNew}>{t.newDevice}</Button>}>
      <p className="form-hint">{t.attachHint}</p>
      {list.length ? <ul className="dev-pick">{list.map((n) => <li key={n}><button type="button" onClick={() => { setName(ip, n); toast(t.attached(n), 'good'); onClose(); }}><span className="truncate">{n}</span>{n === likely && <span className="muted">{t.likely}</span>}</button></li>)}</ul> : <p className="dev-pick muted">{t.needName}</p>}
    </Sheet>
  );
}
