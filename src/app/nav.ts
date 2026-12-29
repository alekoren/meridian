import { ArrowLeftRight, ChartColumn, Cpu, Gauge, ListFilter, MonitorSmartphone, ScrollText, Settings2, Stethoscope, Waypoints } from 'lucide-react';
import { defineMessages } from '@/i18n';
import type { Icon } from '@/ui';
import type { Route } from './router';
export const navMsgs = defineMessages({
  overview: ['Обзор', 'Overview'], proxies: ['Прокси', 'Proxies'], connections: ['Соединения', 'Connections'], devices: ['Устройства', 'Devices'], rules: ['Правила', 'Rules'],
  analytics: ['Трафик', 'Traffic'], logs: ['Журнал', 'Logs'], diagnostics: ['Диагностика', 'Diagnostics'], core: ['Ядро', 'Core'], settings: ['Настройки', 'Settings'],
});
export const NAV: { route: Route; icon: Icon }[] = [
  { route: 'overview', icon: Gauge }, { route: 'proxies', icon: Waypoints }, { route: 'connections', icon: ArrowLeftRight }, { route: 'devices', icon: MonitorSmartphone },
  { route: 'rules', icon: ListFilter }, { route: 'analytics', icon: ChartColumn }, { route: 'logs', icon: ScrollText }, { route: 'diagnostics', icon: Stethoscope }, { route: 'core', icon: Cpu }, { route: 'settings', icon: Settings2 },
];
