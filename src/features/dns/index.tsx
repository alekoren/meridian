import { FileText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { navMsgs } from '@/app/nav';
import { navigate, useLocation } from '@/app/router';
import { useM } from '@/i18n';
import { startLogs, useFailures } from '@/stores/logs';
import { loadRules, useRules } from '@/stores/rules';
import { Button, PageHeader, Segmented } from '@/ui';
import { DnsTab } from './Dns';
import { FailuresTab } from './Failures';
import { Report } from './Report';
import { RouteTab } from './Route';
import { ServicesTab } from './Services';
import { m } from './words';
import './diagnostics.css';

type Tab = 'route' | 'failures' | 'services' | 'dns';
export default function DiagnosticsPage() {
  const t = useM(m); const { params } = useLocation(); const [report, setReport] = useState(false); const errors = useFailures((s) => s.items.reduce((n, f) => n + (f.blocked ? 0 : 1), 0));
  const tab: Tab = params.host ? 'route' : (['failures', 'services', 'dns'] as const).find((x) => x === params.tab) ?? 'route';
  useEffect(() => { startLogs(); if (!useRules.getState().loaded) void loadRules(); }, []);
  return (
    <>
      <PageHeader title={useM(navMsgs).diagnostics} actions={<Button icon={FileText} onClick={() => setReport(true)}>{t.report}</Button>} />
      <div className="dgn-tabs"><Segmented<Tab> label={t.tabs} value={tab} onChange={(v) => navigate('diagnostics', { tab: v === 'route' ? undefined : v })} options={[{ value: 'route', label: t.route }, { value: 'failures', label: t.failures, count: errors || undefined }, { value: 'services', label: t.services }, { value: 'dns', label: t.dns }]} /></div>
      {tab === 'route' ? <RouteTab /> : tab === 'failures' ? <FailuresTab /> : tab === 'services' ? <ServicesTab /> : <DnsTab />}
      {report && <Report onClose={() => setReport(false)} />}
    </>
  );
}
