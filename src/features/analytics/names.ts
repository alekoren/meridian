import { useMemo } from 'react';
import { useDeviceName } from '@/app/hooks';
import { defineMessages, useM } from '@/i18n';
import { OTHER_SITE } from '@/stores/history';

const m = defineMessages({ direct: ['Напрямую', 'Direct'], reject: ['Заблокировано', 'Blocked'], noRule: ['Без правила', 'No rule'], small: ['Мелкие сайты', 'Small sites'], match: ['Остальное (Match)', 'Everything else (Match)'], unknown: ['Неизвестно', 'Unknown'] });
/** Plain names for what the core reports in its own terms. */
export function useNames() {
  const t = useM(m); const device = useDeviceName();
  return useMemo(() => ({
    device,
    exit: (n: string) => (n === 'DIRECT' || n === 'COMPATIBLE' ? t.direct : n.startsWith('REJECT') ? t.reject : n || t.unknown),
    site: (s: string) => (s === OTHER_SITE ? t.small : s || t.unknown),
    rule: (r: string) => (!r ? t.noRule : r === 'Match' ? t.match : r.replace(',', ': ')),
  }), [device, t]);
}
