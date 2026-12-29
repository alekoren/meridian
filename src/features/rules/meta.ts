import type { Rule } from '@/api/types';
import { defineMessages, plural } from '@/i18n';
import { isLan } from '@/features/dns/explain';

/** Plain names of rule types. The spelling used in the config is shown in the details. */
export const typeMsgs = defineMessages({
  Domain: ['Один адрес', 'Exact domain'], DomainSuffix: ['Сайт целиком', 'Whole site'], DomainKeyword: ['Слово в адресе', 'Word in domain'], DomainRegex: ['Адрес по выражению', 'Domain regex'], DomainWildcard: ['Адрес по маске', 'Domain wildcard'],
  GeoSite: ['Категория сайтов', 'Site category'], GeoIP: ['Страна адреса', 'Address country'], SrcGeoIP: ['Страна источника', 'Source country'], IPASN: ['Сеть провайдера', 'Network (ASN)'], SrcIPASN: ['Сеть источника', 'Source network (ASN)'],
  IPCIDR: ['Диапазон адресов', 'Address range'], SrcIPCIDR: ['Устройство', 'Device address'], IPSuffix: ['Окончание адреса', 'Address suffix'], SrcIPSuffix: ['Окончание источника', 'Source suffix'],
  SrcPort: ['Порт источника', 'Source port'], DstPort: ['Порт', 'Port'], InPort: ['Входящий порт', 'Inbound port'], InUser: ['Входящий пользователь', 'Inbound user'], InName: ['Вход', 'Inbound name'], InType: ['Тип входа', 'Inbound type'],
  ProcessName: ['Программа', 'Program'], ProcessPath: ['Путь программы', 'Program path'], ProcessNameRegex: ['Программа по выражению', 'Program regex'], ProcessPathRegex: ['Путь по выражению', 'Program path regex'], ProcessNameWildcard: ['Программа по маске', 'Program wildcard'], ProcessPathWildcard: ['Путь по маске', 'Program path wildcard'],
  Match: ['Всё остальное', 'Everything else'], RuleSet: ['Набор правил', 'Rule set'], Network: ['Протокол', 'Protocol'], DSCP: ['Метка DSCP', 'DSCP mark'], Uid: ['Пользователь системы', 'System user'], RematchName: ['Повторная проверка', 'Rematch'], SubRules: ['Вложенный список', 'Sub-rules'], AND: ['Все условия', 'All conditions'], OR: ['Любое условие', 'Any condition'], NOT: ['Кроме', 'Except'],
});
const CONFIG: Record<string, string> = { IPCIDR: 'IP-CIDR', SrcIPCIDR: 'SRC-IP-CIDR', IPASN: 'IP-ASN', SrcIPASN: 'SRC-IP-ASN', IPSuffix: 'IP-SUFFIX', SrcIPSuffix: 'SRC-IP-SUFFIX', GeoIP: 'GEOIP', SrcGeoIP: 'SRC-GEOIP', GeoSite: 'GEOSITE', SubRules: 'SUB-RULE', DSCP: 'DSCP', Uid: 'UID', AND: 'AND', OR: 'OR', NOT: 'NOT' };
/** DomainSuffix -> DOMAIN-SUFFIX */
export const configType = (t: string) => CONFIG[t] ?? t.replace(/([a-z])([A-Z])/g, '$1-$2').toUpperCase();
/** Conditions of a logic rule come as `((RuleSet,ads) && (!(Network,udp)))`; the config has `((RULE-SET,ads),((NETWORK,udp)))`. */
const logicPayload = (p: string) => p.replace(/\(([A-Za-z]+),/g, (all, t: string) => (Object.hasOwn(typeMsgs, t) ? `(${configType(t)},` : all)).replace(/\) (?:&&|\|\|) \(/g, '),(').replace(/\(!\(/g, '((');
/** As it is written in the config. The core does not report extra words such as no-resolve. */
export const configLine = (r: Pick<Rule, 'type' | 'payload' | 'proxy'>) => [configType(r.type), /^(AND|OR|NOT)$/.test(r.type) ? logicPayload(r.payload) : r.payload, r.proxy].filter(Boolean).join(',');
/** Rules that may carry no-resolve (or src) in the file. */
export const hidesWords = (r: Pick<Rule, 'type' | 'payload'>) => /^(IPCIDR|IPSuffix|GeoIP|IPASN|RuleSet)$/.test(r.type) || (/^(AND|OR|NOT)$/.test(r.type) && /\((IPCIDR|IPSuffix|GeoIP|IPASN|RuleSet),/.test(r.payload));
export const isBlock = (target: string) => /^REJECT(-DROP)?$/.test(target);
export const neverHit = (r: Rule) => !!r.extra && r.extra.hitCount === 0;
/** What can break when the rule is switched off. */
export function risk(r: Rule): 'match' | 'lan' | null {
  if (r.type === 'Match') return 'match';
  if (r.proxy !== 'DIRECT') return null;
  if (r.type === 'GeoIP') return /^(lan|private)$/i.test(r.payload) ? 'lan' : null;
  if (r.type === 'IPCIDR') return isLan(r.payload.split('/')[0]!) ? 'lan' : null;
  if (r.type === 'SrcIPCIDR') return 'lan';
  if (r.type === 'GeoSite') return /^private$/i.test(r.payload) ? 'lan' : null;
  if (/^Domain/.test(r.type)) return /(^|\.)(lan|local|localhost|home|internal|home\.arpa|localdomain)$/i.test(r.payload) ? 'lan' : null;
  return r.type === 'RuleSet' && /(^|[-_ ])(lan|private|local)([-_ ]|$)/i.test(r.payload) ? 'lan' : null;
}
export type SortKey = 'order' | 'hits' | 'recent';
export type StateKey = 'all' | 'never' | 'off';
export const m = defineMessages({
  count: [(n: number) => `${n} ${plural(n, 'правило', 'правила', 'правил')}`, (n: number) => `${n} ${n === 1 ? 'rule' : 'rules'}`],
  shown: [(n: number, all: number) => `${n} из ${all}`, (n: number, all: number) => `${n} of ${all}`],
  tabs: ['Вид', 'View'], rules: ['Правила', 'Rules'], sets: ['Наборы', 'Rule sets'], search: ['Адрес, набор, группа', 'Address, set, group'], anyType: ['Любой тип', 'Any type'], anyTarget: ['Любая группа', 'Any target'], type: ['Тип правила', 'Rule type'], target: ['Куда направляет', 'Target'],
  state: ['Состояние', 'State'], never: ['Не срабатывали', 'Never matched'], anyState: ['Любой статус', 'Any state'], off: ['Выключенные', 'Switched off'], all: ['Все', 'All'],
  sort: ['Порядок', 'Order'], order: ['Порядок ядра', 'Core order'], byHits: ['Чаще срабатывают', 'Most matched'], byRecent: ['Недавно сработали', 'Recently matched'],
  how: ['Ядро проверяет правила сверху вниз и останавливается на первом подходящем.', 'The core checks rules from the top and stops at the first match.'],
  since: ['Счётчики идут с последней загрузки настроек.', 'Counters start at the last config load.'], old: ['Это ядро не считает срабатывания и не умеет выключать правила. Нужна версия 1.19.19 или новее.', 'This core does not count matches or switch rules off. It needs version 1.19.19 or newer.'],
  colNo: ['№', 'No.'], colWhat: ['Условие', 'Condition'], colTo: ['Куда', 'Target'], colHits: ['Сработало', 'Matched'], colMiss: ['Не подошло', 'Not matched'], colLast: ['Последний раз', 'Last match'],
  hits: [(n: string) => `Сработало ${n}`, (n: string) => `Matched ${n}`], none: ['Не срабатывало', 'Never matched'], misses: [(n: string) => `не подошло ${n}`, (n: string) => `not matched ${n}`], everything: ['Всё, что не подошло выше', 'Whatever did not match above'],
  offTag: ['Выключено', 'Off'], untilRestart: ['до перезапуска ядра', 'until the core restarts'], toggle: [(n: number) => `Правило ${n} действует`, (n: number) => `Rule ${n} is active`],
  offBanner: [(n: number) => `Выключено ${n} ${plural(n, 'правило', 'правила', 'правил')} до перезапуска ядра или загрузки настроек.`, (n: number) => `${n} ${n === 1 ? 'rule is' : 'rules are'} off until the core restarts or reloads its config.`], enableAll: ['Включить все', 'Switch all on'],
  offDone: [(n: number) => `Правило ${n} выключено до перезапуска ядра`, (n: number) => `Rule ${n} is off until the core restarts`], onDone: [(n: number) => `Правило ${n} снова действует`, (n: number) => `Rule ${n} is active again`], allOn: ['Все правила снова действуют', 'All rules are active again'], undo: ['Вернуть', 'Undo'],
  changed: ['Список правил изменился. Он обновлён: проверьте номер и повторите.', 'The rule list has changed. It is refreshed now: check the number and try again.'], notApplied: ['Ядро не применило изменение', 'The core did not apply the change'], unsupported: ['Это ядро не умеет выключать правила', 'This core cannot switch rules off'], failed: [(e: string) => `Не удалось: ${e}`, (e: string) => `Failed: ${e}`],
  riskTitle: [(n: number) => `Выключить правило ${n}?`, (n: number) => `Switch off rule ${n}?`], turnOff: ['Выключить', 'Switch off'],
  riskMatch: [(t: string) => `Это последнее правило: сейчас всё, что не подошло выше, идёт в «${t}». Без него такой трафик пойдёт напрямую, минуя прокси. Действует до перезапуска ядра.`, (t: string) => `This is the last rule: whatever did not match above now goes to “${t}”. Without it such traffic goes direct, bypassing proxies. Lasts until the core restarts.`],
  riskLan: ['Правило оставляет домашнюю сеть или устройство без прокси. Без него могут перестать открываться роутер, эта панель и устройства в доме. Действует до перезапуска ядра.', 'This rule keeps the home network or a device off the proxy. Without it the router, this panel and devices at home may stop opening. Lasts until the core restarts.'],
  emptyTitle: ['Правил нет', 'No rules'], emptyBody: ['Они появятся, когда в файле настроек ядра будет раздел rules.', 'They appear once the core config has a rules section.'], filteredBody: ['Ни одно правило не подходит под фильтры.', 'No rule fits the filters.'], reset: ['Сбросить фильтры', 'Reset filters'], loadError: ['Правила не загрузились', 'Rules did not load'], badRegex: ['Ошибка в выражении', 'Invalid expression'],
  line: ['Строка в настройках', 'Line in config'], copyLine: ['Копировать строку', 'Copy line'], words: ['Ядро не сообщает о словах no-resolve и src. Если они есть в файле, допишите их в строку.', 'The core does not report the words no-resolve and src. If the file has them, add them to the line.'], openTarget: ['Открыть группу', 'Open group'], openConns: ['Соединения по правилу', 'Connections by this rule'], openSet: ['Открыть набор', 'Open set'], entries: ['Записей', 'Entries'], share: ['Доля совпадений', 'Match share'], subRule: ['Вложенный список', 'Sub-rule list'],
  shareOf: [(p: string, n: string) => `${p} из ${n} проверок`, (p: string, n: string) => `${p} of ${n} checks`],
  setsEmpty: ['Наборов правил нет', 'No rule sets'], setsEmptyBody: ['Здесь будут списки сайтов и адресов из раздела rule-providers.', 'Lists of sites and addresses from the rule-providers section appear here.'], setsError: ['Наборы не загрузились', 'Rule sets did not load'],
  setsCount: [(n: number) => `${n} ${plural(n, 'набор', 'набора', 'наборов')}`, (n: number) => `${n} ${n === 1 ? 'set' : 'sets'}`], records: [(n: number, s: string) => `${s} ${plural(n, 'запись', 'записи', 'записей')}`, (n: number, s: string) => `${s} ${n === 1 ? 'entry' : 'entries'}`],
  behDomain: ['Сайты', 'Sites'], behIp: ['Адреса', 'Addresses'], behMixed: ['Смешанный', 'Mixed'], vehHttp: ['скачивается', 'downloaded'], vehFile: ['файл на роутере', 'file on the router'], vehInline: ['внутри настроек', 'inside the config'],
  updated: [(s: string) => `обновлён ${s}`, (s: string) => `updated ${s}`], neverUpdated: ['ещё не загружен', 'not loaded yet'], updateOne: [(s: string) => `Обновить ${s}`, (s: string) => `Update ${s}`], updateAll: ['Обновить все', 'Update all'], progress: [(a: number, b: number) => `${a} из ${b}`, (a: number, b: number) => `${a} of ${b}`], stop: ['Остановить', 'Stop'],
  setOk: [(s: string) => `Набор обновлён: ${s}`, (s: string) => `Set updated: ${s}`], allOk: ['Наборы обновлены', 'Sets updated'], someBad: [(n: number) => `Не обновились: ${n}. Загруженные раньше версии остались в работе.`, (n: number) => `Not updated: ${n}. Versions loaded earlier stay in use.`], keepOld: ['Работает прежняя версия.', 'The previous version stays in use.'],
  usedBy: [(n: number) => `в ${n} ${plural(n, 'правиле', 'правилах', 'правилах')}`, (n: number) => `in ${n} ${n === 1 ? 'rule' : 'rules'}`], unused: ['нет в основном списке правил, но может использоваться в sub-rules или DNS', 'not in the main rule list; may be used in sub-rules or DNS'], emptySet: ['Набор пуст: ничего не ловит', 'The set is empty and matches nothing'],
});
