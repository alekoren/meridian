import { useSettings } from '@/stores/settings';

export type Lang = 'ru' | 'en';
type Msg = string | ((...args: never[]) => string);

/** Co-located messages: `defineMessages({ title: ['Прокси', 'Proxies'] })`. Values may be functions of parameters. */
export function defineMessages<T extends Record<string, readonly [Msg, Msg]>>(m: T) {
  return m;
}
type Resolved<T extends Record<string, readonly [Msg, Msg]>> = {
  [K in keyof T]: T[K][0] extends (...a: infer A) => string ? (...a: A) => string : string;
};

const cache = new WeakMap<object, Partial<Record<Lang, unknown>>>();
export function resolveMessages<T extends Record<string, readonly [Msg, Msg]>>(m: T, lang: Lang): Resolved<T> {
  let entry = cache.get(m);
  if (!entry) cache.set(m, (entry = {}));
  if (!entry[lang]) {
    const i = lang === 'ru' ? 0 : 1;
    entry[lang] = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v[i]]));
  }
  return entry[lang] as Resolved<T>;
}
/** React hook: returns messages in the current language. */
export function useM<T extends Record<string, readonly [Msg, Msg]>>(m: T): Resolved<T> {
  return resolveMessages(m, useSettings((s) => s.lang));
}
/** Outside React (toasts from stores). */
export function getM<T extends Record<string, readonly [Msg, Msg]>>(m: T): Resolved<T> {
  return resolveMessages(m, useSettings.getState().lang);
}
/** Russian plural: plural(5, 'узел', 'узла', 'узлов') */
export function plural(n: number, one: string, few: string, many: string) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many;
}

/** Words shared by every screen. */
export const common = defineMessages({
  cancel: ['Отмена', 'Cancel'], close: ['Закрыть', 'Close'], save: ['Сохранить', 'Save'], apply: ['Применить', 'Apply'],
  remove: ['Удалить', 'Delete'], retry: ['Повторить', 'Retry'], refresh: ['Обновить', 'Refresh'], search: ['Поиск', 'Search'],
  copy: ['Копировать', 'Copy'], copyFail: ['Браузер не дал скопировать', 'The browser did not allow copying'], copied: ['Скопировано', 'Copied'], all: ['Все', 'All'], none: ['Нет', 'None'], more: ['Ещё', 'More'],
  on: ['Включено', 'On'], off: ['Выключено', 'Off'], loading: ['Загрузка', 'Loading'], error: ['Ошибка', 'Error'],
  nothingFound: ['Ничего не найдено', 'Nothing found'], clearSearch: ['Очистить поиск', 'Clear search'], actions: ['Действия', 'Actions'],
  download: ['Скачать', 'Download'], upload: ['Отдача', 'Upload'], downloadTraffic: ['Загрузка', 'Download'], pause: ['Пауза', 'Pause'], resume: ['Продолжить', 'Resume'],
  filters: ['Фильтры', 'Filters'], reset: ['Сбросить', 'Reset'], details: ['Подробности', 'Details'], settings: ['Настройки', 'Settings'],
});
