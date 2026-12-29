import type { ProxyProvider, RuleProvider } from '@/api/types';
import type { Route } from '@/app/router';

export type IssueKind = 'lost' | 'noSecret' | 'subExpired' | 'subExpires' | 'subOut' | 'subLow' | 'provEmpty' | 'provDead' | 'provStale' | 'rulesEmpty' | 'exitDown';
export interface Issue { id: string; kind: IssueKind; tone: 'down' | 'poor' | 'fair'; name: string; /** days, percent or group names, by kind */ n?: number; groups?: string[]; to: [Route, Record<string, string>] }
const DAY = 86400e3;
interface Input {
  status: string; /** null = unknown or demo */ hasSecret: boolean | null; providers: ProxyProvider[]; ruleProviders: RuleProvider[]; now: number;
  /** shown groups with the node they use now; delay 0 = did not answer the last check */
  exits: { group: string; leaf: string; delay: number | undefined }[];
}
/** Only things the core actually reported. Untested nodes and unknown limits are not problems. */
export function findIssues(o: Input): Issue[] {
  if (o.status === 'lost' || o.status === 'failed') return [{ id: 'lost', kind: 'lost', tone: 'down', name: '', to: ['settings', { section: 'cores' }] }];
  const out: Issue[] = []; const add = (kind: IssueKind, tone: Issue['tone'], name: string, to: Issue['to'], more: Partial<Issue> = {}) => out.push({ id: `${kind}:${name}`, kind, tone, name, to, ...more });
  const down = new Map<string, string[]>(); for (const e of o.exits) if (e.delay === 0) down.set(e.leaf, [...(down.get(e.leaf) ?? []), e.group]);
  for (const [leaf, groups] of down) add('exitDown', 'down', leaf, ['proxies', { group: groups[0]! }], { groups });
  const prov: Issue['to'] = ['proxies', { tab: 'providers' }];
  for (const p of o.providers) {
    const s = p.subscriptionInfo; const exp = s?.Expire ? s.Expire * 1000 - o.now : null; const used = s?.Total ? ((s.Upload ?? 0) + (s.Download ?? 0)) / s.Total : null;
    if (exp != null && exp <= 0) add('subExpired', 'down', p.name, prov); else if (exp != null && exp <= 7 * DAY) add('subExpires', 'fair', p.name, prov, { n: Math.ceil(exp / DAY) });
    if (used != null && used >= 1) add('subOut', 'down', p.name, prov); else if (used != null && used >= 0.9) add('subLow', 'fair', p.name, prov, { n: Math.floor(used * 100) });
    const nodes = p.proxies ?? [];
    // COMPATIBLE is the placeholder of a list that did not load.
    if (!nodes.filter((n) => n.name !== 'COMPATIBLE').length) add('provEmpty', 'poor', p.name, prov);
    else if (nodes.every((n) => n.history?.length && n.history.at(-1)!.delay === 0)) add('provDead', 'poor', p.name, prov, { n: nodes.length });
    const at = p.updatedAt ? Date.parse(p.updatedAt) : NaN; if (p.vehicleType === 'HTTP' && at > 0 && o.now - at > 7 * DAY) add('provStale', 'fair', p.name, prov, { n: Math.floor((o.now - at) / DAY) });
  }
  for (const r of o.ruleProviders) if (r.ruleCount === 0 && r.vehicleType !== 'Inline') add('rulesEmpty', 'poor', r.name, ['rules', { tab: 'providers' }]);
  if (o.hasSecret === false) add('noSecret', 'fair', '', ['settings', { section: 'safety' }]);
  const w = { down: 0, poor: 1, fair: 2 }; return out.sort((a, b) => w[a.tone] - w[b.tone]);
}
