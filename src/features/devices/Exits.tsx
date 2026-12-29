import { useM } from '@/i18n';
import { bytes, percent } from '@/lib/format';
import { m } from './messages';
import type { Device } from './model';
import { useProxies } from '@/stores/proxies';

const PALETTE = ['var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c8)', 'var(--c7)'];
/** A group keeps its colour everywhere on the screen: it depends on its place in the config. */
export function useExitLook() {
  const t = useM(m); const groups = useProxies((s) => s.groups);
  return { color: (e: string) => (e === 'DIRECT' ? 'var(--c6)' : e === 'REJECT' ? 'var(--idle)' : PALETTE[Math.max(0, groups.indexOf(e)) % PALETTE.length]!), name: (e: string) => (e === 'DIRECT' ? t.direct : e === 'REJECT' ? t.rejected : e || '–') };
}
export function ShareBar({ d }: { d: Device }) {
  const look = useExitLook();
  return <span className="dev-bar" role="img" aria-label={d.exits.map((e) => `${look.name(e.exit)} ${percent(e.share)}`).join(', ')}>{d.exits.filter((e) => e.share > 0).map((e) => <i key={e.exit} style={{ flexGrow: Math.max(0.015, e.share), background: look.color(e.exit) }} />)}</span>;
}
export function ExitSummary({ d }: { d: Device }) {
  const t = useM(m); const look = useExitLook();
  const direct = d.exits.find((e) => e.exit === 'DIRECT'); const via = d.exits.filter((e) => e.exit !== 'DIRECT'); const seen = via.filter((e) => e.share > 0); const top = (seen.length ? seen : via).slice(0, 2);
  return (
    <div className="dev-share"><ShareBar d={d} />
      <div className="dev-legend">{top.map((e) => <span key={e.exit} className="row"><i className="dot" style={{ background: look.color(e.exit) }} /><span className="truncate">{look.name(e.exit)}</span><span className="num">{percent(e.share)}</span></span>)}</div>
      <div className="dev-direct num"><i className="dot" style={{ background: look.color('DIRECT') }} /><span className="truncate">{direct ? t.directLine(direct.count, bytes(direct.up + direct.down)) : t.directNone}</span></div>
    </div>
  );
}
