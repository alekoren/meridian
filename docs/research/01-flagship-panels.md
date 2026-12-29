# Флагманские панели: metacubexd и zashboard

Дата среза: 29.12.2026. Анализ исходного кода для проекта Meridian.

| | metacubexd (далее M) | zashboard (далее Z) |
|---|---|---|
| Репозиторий | [MetaCubeX/metacubexd](https://github.com/MetaCubeX/metacubexd) | [Zephyruso/zashboard](https://github.com/Zephyruso/zashboard) |
| Прочитанная версия | v1.281.1 (22.12.2026), коммит `6239a89` | v3.30.0 (октябрь 2026), коммит `a35833e` (27.11.2026) |
| Состояние | активно развивается | репозиторий в архиве, только чтение |
| Лицензия | MIT | MIT |
| Стек | Nuxt/Vue, Highcharts, d3 | Vue, daisyUI, TanStack, ECharts, three |

**Как читать.** Описания поведения взяты из чтения исходников на этих коммитах, если рядом нет пометки **[вывод]**. **[вывод]** — моя оценка. **[changelog]** — утверждение авторов, я его не воспроизводил. Панели не запускались, производительность не измерялась. Ссылки ведут на зафиксированные коммиты.

**Лицензии.** MIT разрешает заимствование с сохранением уведомления об авторстве, но в Meridian берём только идеи, без копирования кода, иконок и текстов переводов.

**Главное ограничение.** M выпускается ещё и с собственным серверным агентом (desktop, all-in-one). Профили, редактор YAML, CRUD правил, правка DNS/TUN, бэкап в WebDAV и управление процессом ядра работают через агент. Статической панели из `external-ui` они недоступны: стандартный API ядра этого не даёт. Не обещаем их в Meridian.

## 1. Инвентарь функций

### 1.1 Подключение и несколько бэкендов

| Функция | Где | Как работает | Доказательство | Оценка |
|---|---|---|---|---|
| Автоподключение по URL | Z | `#/setup?hostname&port&secret&protocol&secondaryPath&label&disableUpgradeCore&disableTunMode`; старые `http`/`https`. Читает и query, и hash | [Z: helper/utils.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/utils.ts) | Самый полный набор |
| То же | M | `?hostname&port&http\|https&secret&credentials=include` | [M: composables/useConnect.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useConnect.ts) | `credentials` нужен за прокси с авторизацией |
| Подключение без параметров | Z | Проверяет тот же origin и `127.0.0.1:9090`; приоритет у своего origin; ввод пользователя отменяет пробу | [Z: views/SetupPage.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/views/SetupPage.vue) | Идеально для роутера |
| То же | M | Runtime-конфиг, `config.js`, затем `127.0.0.1:9090` | [M: composables/useConnect.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useConnect.ts) | `config.js` удобен для преднастройки |
| Диагностика отказа | Z | Различает офлайн, CORS, mixed content, недоступность, 401, таймаут, чужой endpoint | [Z: helper/connectivity.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/connectivity.ts) | Взять обязательно |
| Несколько бэкендов | обе | Список с метками; при смене Z останавливает все потоки и начинает новую сессию | [Z: assembly/session.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/session.ts), [M: stores/endpoint.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/stores/endpoint.ts) | У Z чище жизненный цикл |
| Ответ 401 | Z | Открывает правку текущего бэкенда | [Z: api/http.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/api/http.ts) | Лучше выброса на setup |
| Карта возможностей | Z | `can('...')` по типу ядра (mihomo, honk, dae); неподдерживаемое скрыто | [Z: assembly/backend.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/backend.ts) | Нужна и нам, по версии ядра |

### 1.2 Обзор

| Функция | Где | Как работает | Доказательство |
|---|---|---|---|
| Графики трафика, памяти, соединений | обе | Z: окно 60 с. M: Highcharts, буферы вне реактивности | [Z: components/settings/overview/OverviewSettings.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/overview/OverviewSettings.vue), [M: pages/overview.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/overview.vue), [M: stores/global.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/stores/global.ts) |
| Настройка карточек | Z | Порядок и скрытие | [Z: components/settings/overview/OverviewCard.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/overview/OverviewCard.vue) |
| Топология | обе | Z: sankey из 4 слоёв. M: дерево d3, по умолчанию выключено | [Z: components/overview/topology.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/overview/topology.ts), [M: components/NetworkTopology.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/components/NetworkTopology.vue) |
| История трафика | обе | Z: по источнику, домену, процессу, выходу, группе. M: поминутные дельты, тренд, детализация | [Z: components/overview/ConnectionHistory.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/overview/ConnectionHistory.vue), [M: pages/traffic.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/traffic.vue), [M: composables/useDataUsage.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useDataUsage.ts) |
| Доступность сервисов | M | Google, YouTube, Netflix, OpenAI и др. через delay-тест узла. **Не** проверка разблокировки | [M: composables/useReachabilityBoard.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useReachabilityBoard.ts) |
| IP и сеть | Z | Проверка внешнего IP с маскированием; глобус 2D/3D | [Z: components/overview/IPCheck.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/overview/IPCheck.vue), [Z: components/overview/EarthGlobeCard.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/overview/EarthGlobeCard.vue) |
| Топ прокси, TCP/UDP | M | Топ-5 и круговые диаграммы | [M: pages/overview.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/overview.vue) |

Глобус ради роутера не нужен: текстуры и three увеличивают поставку **[вывод]**.

### 1.3 Прокси и группы

| Функция | Где | Как работает | Доказательство |
|---|---|---|---|
| Порядок групп | Z | По `GLOBAL.all`; режим ядра управляет показом GLOBAL; есть показ hidden | [Z: helper/proxies.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/proxies.ts), [Z: assembly/proxies/actions.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/proxies/actions.ts) |
| Виды | M | Карточки, список, таблица, master-detail; ширина 180/132/104 px | [M: pages/proxies.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/proxies.vue), [M: components/ProxyMasterDetail.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/components/ProxyMasterDetail.vue) |
| Вид | Z | Две колонки, свёртка всех, мин. ширина карточки, настройки в самой странице | [Z: components/controls/ProxiesCtrl.tsx](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/controls/ProxiesCtrl.tsx) |
| Папки групп | Z | Авто, regex, исключения, ручной состав; включаются сами при >20 группах | [Z: store/proxy-folders.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/store/proxy-folders.ts) |
| Фасеты узлов | M | Регион, протокол, UDP/XUDP со счётчиками; OR внутри фасета, AND между ними | [M: components/ProxyMasterDetail.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/components/ProxyMasterDetail.vue) |
| Сортировка | Z | Как в конфиге, имя ↑↓, задержка ↑↓ | [Z: components/controls/ProxiesCtrl.tsx](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/controls/ProxiesCtrl.tsx) |
| Сортировка | M | Natural, задержка, качество, имя; непроверенные всегда внизу | [M: pages/proxies.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/proxies.vue) |
| Оценка качества | M | Задержка 50 %, стабильность 30 %, успешность 20 %, до 20 замеров | [M: utils/nodeScoring.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/utils/nodeScoring.ts) |
| История замеров | M | Sparkline, min/avg/max, джиттер, успешность | [M: components/Latency.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/components/Latency.vue) |
| Закреплённый выбор | обе | Замок при `fixed === now`; снятие через `DELETE /proxies/{group}` | [Z: components/proxies/ProxyGroupNow.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/proxies/ProxyGroupNow.vue), [M: pages/proxies.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/proxies.vue) |
| Smart-группы | Z | Веса, ранг узла, сброс кеша, блокировка соединения | [Z: api/clash.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/api/clash.ts) |
| Разрыв старых соединений | Z | После смены узла закрывает цепочки с этой группой | [Z: assembly/proxies/actions.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/proxies/actions.ts) |
| Скорость группы | Z | Одна общая карта по активным соединениям | [Z: helper/proxy-group-traffic.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/proxy-group-traffic.ts) |
| Иконки | обе | Z: кеш, очистка SVG, замена, размер. M: SVG как CSS-маска | [Z: components/proxies/ProxyIcon.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/proxies/ProxyIcon.vue), [M: components/ProxyGroupIcon.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/components/ProxyGroupIcon.vue) |
| URL теста на группу | Z | Приоритет: панель, конфиг, глобальный | [Z: assembly/proxies/latency.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/proxies/latency.ts), [Z: components/settings/proxies/GroupTestUrlsSettings.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/proxies/GroupTestUrlsSettings.vue) |

### 1.4 Провайдеры

- Обе: обновление, health-check, срок подписки и расход трафика. В Z полоса желтеет с 70 % и краснеет с 90 %: [Z: components/proxies/ProxyProvider.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/proxies/ProxyProvider.vue).
- M проверяет узел провайдера отдельным путём `/providers/proxies/{p}/{n}/healthcheck`, что важно при одинаковых именах: [M: composables/useBatchLatencyTest.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useBatchLatencyTest.ts).
- Провайдеры правил обновляются прямо из карточки правила: [Z: components/rules/RuleCard.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/rules/RuleCard.vue).

### 1.5 Соединения

| Функция | Где | Как работает | Доказательство |
|---|---|---|---|
| Активные, закрытые, все | Z | В «все» закрытые остаются на месте, но тускнеют; хранит 500 | [Z: store/connections.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/store/connections.ts), [Z: assembly/connections.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/connections.ts) |
| Активные, закрытые | M | Хранит 200 | [M: stores/connections.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/stores/connections.ts) |
| Таблица | Z | 20+ колонок, сортировка, группировка, ширина, закрепление, перетаскивание | [Z: components/connections/ConnectionTable.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/connections/ConnectionTable.vue) |
| Таблица | M | Составные двухстрочные колонки, сортировка в 3 состояния, страницы по 20-200 | [M: components/connections/ConnectionsTable.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/components/connections/ConnectionsTable.vue) |
| Карточки на телефоне | Z | Вид выбирается по экрану | [Z: views/ConnectionsPage.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/views/ConnectionsPage.vue) |
| Поиск | Z | Regex по видимым колонкам, опционально и по скрытым | [Z: helper/search.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/search.ts) |
| Быстрое скрытие | обе | Z: regex, по умолчанию `direct\|dns-out`. M: простые слова через `,`, `\|` или перевод строки | [Z: store/connections.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/store/connections.ts), [M: pages/connections.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/connections.vue) |
| Детали | Z | Обзор, JSON, прокси; можно сменить узел прямо отсюда | [Z: components/connections/ConnectionDetails.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/connections/ConnectionDetails.vue) |
| Экспорт | M | CSV/JSON отфильтрованного набора | [M: pages/connections.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/connections.vue) |
| Имена устройств | Z | Точный IP, суффикс IPv6, regex, CIDR; область действия на бэкенд | [Z: helper/source-ip.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/source-ip.ts) |
| Обратный DNS | обе | Z: PTR через `/dns/query`, кеш 45 мин, отказы 10 мин | [Z: helper/reverse-dns.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/reverse-dns.ts) |

Метка «quic» в Z — эвристика (UDP на 443 или с `sniffHost`), а не данные ядра.

### 1.6 Правила

- Z: карточки или таблица, размер набора, счётчики hit, включение и выключение, раскрытие целевой группы на месте: [Z: components/rules/RuleCard.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/rules/RuleCard.vue), [Z: helper/rules.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/rules.ts).
- M: сегмент по статусу, чипы типов и политик со стабильными счётчиками, сортировка по типу, имени, попаданиям и последнему попаданию, поиск с ранжированием, сброс прокрутки при фильтрации: [M: pages/rules.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/rules.vue).
- Выключение идёт по **индексу** (`PATCH /rules/disable`). После перезагрузки конфига индексы сдвигаются, поэтому список нужно перечитать до отправки **[вывод]**.

### 1.7 Логи

- Z: до 9999 строк, сброс раз в 500 мс, уровень, тип, regex с историей, скрытие, пауза, очистка, скачивание, имена устройств в тексте, цвета ANSI: [Z: assembly/logs.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/logs.ts), [Z: components/controls/LogsCtrl.tsx](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/controls/LogsCtrl.tsx).
- M: сброс раз в 250 мс, 200-1000 строк, группировка по уровню или типу, копирование, скачивание: [M: stores/logs.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/stores/logs.ts), [M: pages/logs.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/logs.vue).
- На паузе Z отбрасывает строки. Лучше копить их и показывать «+N новых» **[вывод]**.

### 1.8 DNS, конфигурация и ядро

- Запрос DNS и диагностика: [Z: components/settings/backend/DnsQuery.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/backend/DnsQuery.vue), [Z: components/settings/backend/DnsDiagnostics.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/backend/DnsDiagnostics.vue).
- Очистка DNS и fake-ip, обновление geo, перезапуск, обновление ядра (release/alpha/auto) и панели, `PUT /configs`: [Z: api/clash.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/api/clash.ts), [M: pages/config.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/config.vue).
- Порты и базовые настройки: [Z: components/settings/backend/BackendPortsGrid.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/backend/BackendPortsGrid.vue). Текст конфига: [Z: components/settings/backend/UpdateConfigModal.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/backend/UpdateConfigModal.vue).
- Стандартный API не возвращает и не меняет секцию DNS. M прямо пишет об этом: [M: i18n/locales/en.json](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/i18n/locales/en.json).

### 1.9 Настройки, темы, языки

| Функция | Z | M |
|---|---|---|
| Экспорт и импорт | Файл, URL, хранилище ядра `/storage/zashboard`; перед импортом виден список изменяемых ключей: [Z: components/settings/general/ZashboardSettings.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/general/ZashboardSettings.vue) | Версионированный проверяемый файл **без адресов и секретов**: [M: composables/useSettingsBackup.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useSettingsBackup.ts) |
| Автоимпорт | `./zashboard-settings.json` рядом с панелью, по хешу: [Z: helper/auto-import-settings.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/auto-import-settings.ts) | не найден |
| Поиск по настройкам | да: [Z: components/settings/SettingsSearch.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/SettingsSearch.vue) | не найден |
| Скрытие и порядок пунктов | да, есть минимальный набор: [Z: components/settings/SettingsCustomizationDialog.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/SettingsCustomizationDialog.vue) | не найдены |
| Темы | Своя тема, CSS, фон, шрифты: [Z: components/settings/general/CustomTheme.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/general/CustomTheme.vue) | 32 темы, CSS, фон |
| Языки | en, zh, zh-tw, ru: [Z: i18n/ru.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/i18n/ru.ts) | 8, включая ru: [M: i18n/locales/ru.json](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/i18n/locales/ru.json) |

### 1.10 Мобильные жесты, клавиатура, PWA

- **Свайп между разделами** (Z): [Z: composables/use-swipe-router.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/composables/use-swipe-router.ts). **Нижняя панель**: Z — стеклянная, с индикатором и safe-area ([Z: views/HomePage.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/views/HomePage.vue)); M — 4 пункта и «Ещё».
- **Клавиши Z:** `B H P N S 1-6`, переназначаются, конфликты подсвечены: [Z: helper/keyboard.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/keyboard.ts), [Z: components/settings/general/KeyboardShortcutsSettings.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/settings/general/KeyboardShortcutsSettings.vue).
- **Клавиши M:** `g`, затем `o/p/c/r/l/s`; `r`; `?` открывает справку; префикс ждёт 1,5 с: [M: constants/shortcuts.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/constants/shortcuts.ts), [M: components/ShortcutsHelpModal.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/components/ShortcutsHelpModal.vue).
- **PWA Z:** автообновление. **PWA M:** обновление по согласию, `skipWaiting` выключен из-за цикла перезагрузок на iOS (#1740), `config.js` не кешируется: [M: nuxt.config.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/nuxt.config.ts).
- PWA требует HTTPS или localhost. На `http://192.168.x.x` service worker не запустится, поэтому это только улучшение, а не основа.

## 2. Паттерны, которые стоит взять

### 2.1 Страница прокси

- **Раскладка.** Десктоп: слева список групп около 200 px (имя, живые/всего, текущий узел), справа узлы. Планшет: сворачиваемые группы в 2 колонки. Телефон: одна колонка, группа открывается отдельным экраном или листом. Основа — master-detail из M, где рейка на телефоне превращается в горизонтальную ленту.
- **Заголовок группы:** иконка, имя, тип, `живых/всего`, текущий узел, задержка, скорость, кнопка теста. Свёрнутая группа показывает превью: точки, если они помещаются (ширина > 16 px × узлы), иначе полосу из 4 сегментов: [Z: components/proxies/ProxyPreview.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/proxies/ProxyPreview.vue).
- **Сортировка:** как в конфиге, имя, задержка, качество. Непроверенные и недоступные **всегда внизу** при любом направлении. В Z при убывании непроверенные всплывают наверх, это не повторяем.
- **Фильтры:** строка поиска, «скрыть недоступные», фасеты по региону, протоколу и UDP. Счётчики считать от полного набора, чтобы они не прыгали.
- **Выбор:** оптимистично отметить узел, отправить `PUT`, при ошибке откатить и показать причину. Затем, по настройке, закрыть соединения через эту группу.
- **После теста** прокрутить к выбранному узлу и подсветить его.

### 2.2 Типы групп

Как показывать в Meridian. Замок, подпись балансировки и цепочки есть в Z; остальное — моё предложение **[вывод]**.

| Тип | Показ | Тап по узлу |
|---|---|---|
| Selector | Текущий узел | Выбирает |
| URLTest, Fallback | «Авто»; при `fixed` замок и «Вернуть авто» | Закрепляет; предупредить при первом разе |
| LoadBalance | «Балансировка», без одного текущего узла; среднее по участникам | Не выбирает |
| Smart | Ранг и вес, сброс весов | Закрепляет |
| Relay, dialer-proxy | Цепочка «через X» | Зависит от типа |

Вложенность показывать как «Группа → Подгруппа → Узел» с переходом внутрь. Обход `now` обязан иметь защиту от циклов: в M она есть ([M: stores/proxies.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/stores/proxies.ts)), в `getNowProxyNodeName` у Z нет.

### 2.3 Тест задержки

| | Z | M |
|---|---|---|
| Узлы | Скользящий пул, 5 одновременно | Волны по 10, пауза 200 мс |
| Группы | 3 одновременно | Последовательно |
| Провайдеры | «Обновить все» без предела | 3 одновременно |
| Отмена | не найдена | есть |
| Таймаут | Узел `min(2000, настройка)`, группа `max(5000, настройка)` | Клиентский: узел `max(20 с, t+10 с)`, группа `max(30 с, 2t+10 с)` |

Источники: [Z: assembly/proxies/latency.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/proxies/latency.ts), [M: composables/useBatchLatencyTest.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useBatchLatencyTest.ts).

**Рекомендация для Meridian [вывод]:**
1. Скользящий пул: 5 по умолчанию, настройка 1-20. Он ровнее волн: один медленный узел не держит остальные.
2. Для URLTest и Fallback — групповой API ядра. Для Selector — тест узлов из панели.
3. Прогресс `37/120`, кнопка «Стоп», отмена через `AbortController`, отмена при смене бэкенда.
4. Копить результаты и применять пачкой раз в 100-200 мс, а не по одному.
5. Различать «не проверен», «таймаут» и «ошибка связи с ядром». В последнем случае сохранять старое значение, как M.
6. Пороги цвета настраиваются. В Z 400/800 мс, в M 200/500 для HTTP и 800/1500 для HTTPS. Всегда показывать число, а не только цвет.
7. Групповой тест снимает `fixed`: предупредить либо восстановить выбор.

### 2.4 Виртуализация

- **Сетка узлов (Z):** виртуальны строки, а не карточки. Колонки считаются из ширины контейнера, высота измеряется, запас 3 строки, активный узел центрируется: [Z: components/proxies/ProxiesContent.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/proxies/ProxiesContent.vue).
- **Список групп (Z):** виртуален отдельно, размеры кешируются: [Z: components/common/VirtualColumn.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/common/VirtualColumn.vue).
- **Таблицы (Z):** оценка строки 36/40 px, запас 24, пустые строки-отступы сверху и снизу сохраняют настоящий `<table>`.
- **Правила (M):** оценка 88 px, запас 5.
- **Чего не делать:** M в списке узлов добавляет по 50 через `IntersectionObserver`, но не убирает их из DOM: [M: composables/useProgressiveList.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useProgressiveList.ts). Список master-detail там не ограничен окном вообще.

### 2.5 Соединения и история

- **Скорость.** Обе панели берут разницу байтов между сообщениями и считают, что прошла ровно 1 с. Правильно делить на реальный интервал: `Δbytes / Δt`. После паузы вкладки первый замер пропускать.
- **Закрытые** — это id, которые были в прошлом кадре и пропали в новом. Последнее известное состояние уходит в кольцевой буфер.
- **История (предлагаемый алгоритм, на основе обеих):**
  1. По id хранить последние `upload` и `download`.
  2. Первый кадр после подключения — только точка отсчёта, как в M. Иначе в историю попадут байты, прошедшие до открытия панели, как в Z.
  3. Дельты складывать в минутные корзины по измерениям: устройство, домен (eTLD+1), процесс, выход, группа, правило.
  4. Писать в IndexedDB пачкой раз в 30 с и при скрытии вкладки, отдельно для каждого бэкенда.
  5. Если счётчик уменьшился, начать новый отсчёт, **не стирая** историю.
  6. Сжимать минуты в часы и дни; срок хранения выбирает пользователь.
- **Честная подпись:** «Учтено, пока панель была открыта». Без постоянного сборщика полный учёт невозможен.

### 2.6 Топология (sankey)

Схема Z: источник → правило → вход цепочки `chains.at(-1)` → выход `chains[0]`. Ключ узла `слой:имя`, чтобы одно имя в двух слоях не создало цикл. Толщина `log10(count+1)*10`. Порядок по имени, поэтому картинка не прыгает. Обновление замирает, пока открыта подсказка. На телефоне в полноэкранном режиме поворот на 90°: [Z: components/overview/TopologyCharts.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/overview/TopologyCharts.vue).

Улучшения **[вывод]**:
- переключатель «соединения / скорость / трафик»;
- топ-N на слой и «Прочее»;
- клик открывает соединения с готовым фильтром;
- честная подпись, если толщина логарифмическая;
- обновление раз в 2-5 с и только когда блок виден.

### 2.7 Иконки

Встроенный SVG очищать (DOMPurify) или показывать через `<img>`, где скрипты не выполняются. Для внешних: `loading="lazy"`, фиксированный размер, запасной вариант из первой буквы или emoji при ошибке, `alt=""` рядом с именем. У M нет ни `alt`, ни запасного варианта.

### 2.8 Поиск

Токены через пробел объединяются по AND, совпадения подсвечиваются. По умолчанию искать **простой текст**, regex включать кнопкой. Неверный regex показывать ошибкой у поля и сохранять прежний результат. Искать по домену, IP, источнику с меткой, процессу, правилу и цепочке.

### 2.9 Свайп

Значения Z: экран до 768 px; направление фиксируется после 10 px при соотношении 1,2; переход от 35 % ширины или 0,4 px/мс; сопротивление на краях 0,25; анимация 350 мс. Игнорировать поля ввода, canvas, горизонтальную прокрутку, диалоги, выделение текста. Уважать `prefers-reduced-motion`.

## 3. Слабые места и ошибки, которых надо избежать

| # | Проблема | Где | Что делать |
|---|---|---|---|
| 1 | **«Закрыть все» закрывает больше видимого.** При фильтре только по IP или быстром фильтре уходит `DELETE /connections`: проверяется лишь текстовый поиск. Подтверждения нет | [M: pages/connections.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/pages/connections.vue) 668-683 | «Закрыть показанные (N)» и «Закрыть все» раздельно |
| 2 | **Перезапуск ядра стирает всю историю**: уменьшение счётчиков вызывает `clearDataUsage()` | [M: stores/connections.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/stores/connections.ts) 192-204 | Сбросить точку отсчёта, данные оставить |
| 3 | **Пауза теряет закрытые соединения**: `previousMap` обновлён, затем `return` | [Z: assembly/connections.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/connections.ts) 69-85 | Пауза замораживает только показ |
| 4 | Неверный regex молча показывает всё | [Z: helper/search.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/search.ts) | Ошибка у поля |
| 5 | «Простаивающие UDP» закрываются по возрасту, а не простою, один раз при запуске | [Z: assembly/connections.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/connections.ts) | Считать простой по нулевой дельте |
| 6 | `user-scalable=no` запрещает масштаб | [M: nuxt.config.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/nuxt.config.ts) 197-198 | Не ограничивать |
| 7 | История задержки доступна только мышью | [Z: components/proxies/LatencyTag.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/proxies/LatencyTag.vue) | Долгое нажатие и фокус |
| 8 | Группировка рисует все строки раскрытых групп | [M: components/connections/ConnectionsTable.vue](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/components/connections/ConnectionsTable.vue) | Виртуализировать плоский список «заголовок + строки» |
| 9 | «Обновить все» без предела параллельности | [Z: components/controls/ProxiesCtrl.tsx](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/components/controls/ProxiesCtrl.tsx) | Пул 2-3 |
| 10 | Браузер обращается к `api.github.com` и сторонним IP-сервисам | обе | Только по согласию, с явным перечнем |
| 11 | GeoIP отправляет видимые IP третьей стороне (включается вручную) | [M: composables/useGeoLookup.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useGeoLookup.ts) | Данные ядра или локальная база |
| 12 | Переподключение ровно через 3 с | [M: composables/useWebSocket.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useWebSocket.ts) | Экспоненциальная пауза с разбросом |
| 13 | Клавиша `r` перезагружает страницу | [M: composables/useKeyboardShortcuts.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useKeyboardShortcuts.ts) | Обновлять данные |

**Секрет в URL.** Обе панели принимают `secret` в параметрах, а WebSocket Z передаёт токен в query. После чтения сразу убирать секрет через `history.replaceState`, не писать в логи и экспорт. Исключить секрет из query WebSocket нельзя: браузерный API не задаёт заголовки.

**Уроки из changelog [changelog]:**
- M 1.248.6: ячейки таблицы монтировались заново; 1.274.3: таблица мигала при обновлении. Нужны стабильные ключи и ссылки на колонки.
- M 1.261.6: одинаковые имена узлов. Ключ = провайдер + имя.
- M 1.274.0: итоги повторно засчитывались как расход. Нужна точка отсчёта.
- M 1.274.6: в закрытых оставались самые старые записи. Проверить тестом сторону обрезки.
- M 1.275.0: IPv6 без скобок в адресе. M #2302: cookies для прокси с авторизацией.
- M #2272: на обычном HTTP нет `crypto.randomUUID` и `navigator.clipboard`. **Для роутера это основной случай**, нужны запасные варианты.
- M #2325: после обновления панели старый кеш показывал прежнюю версию.
- M #2040: автовыбор брал вложенные группы.
- M 1.261.5: перед обновлением ядра добавлено подтверждение.

## 4. Производительность на больших данных

**Что подтверждено кодом**
- Z держит соединения в `shallowRef`: внутренние поля не отслеживаются. Карта задержек на каждый URL и карта скоростей групп считаются один раз, карточки только читают их: [Z: assembly/proxies/latency.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/proxies/latency.ts), [Z: helper/proxy-group-traffic.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/helper/proxy-group-traffic.ts).
- Z сливает частые сообщения с задержкой 100 мс, логи раз в 500 мс: [Z: api/clash.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/api/clash.ts).
- Z останавливает потоки при смене бэкенда, после возврата во вкладку обновляет прокси: [Z: assembly/session.ts](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/assembly/session.ts), [Z: views/HomePage.vue](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/src/views/HomePage.vue).
- M защищает сокеты счётчиком поколений: поздний ответ старого бэкенда отбрасывается: [M: composables/useWebSocket.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/composables/useWebSocket.ts).

**Что известно от авторов**
- Нагрузочный сценарий Z: 150 групп × 60 узлов × 300 соединений при 10-кратном замедлении CPU. Повод — issue #784, где 150+ групп открывались более 10 с: [test/README.md](https://github.com/Zephyruso/zashboard/blob/a35833eec890c2aaa2bfe5f8797892a6998b4c78/test/README.md).
- Виртуальный список прокси появился в Z 3.26.0, переработка потока соединений в 3.16.0 (#727), ограничение истории в фоне в 3.30.0 (#816) **[changelog]**.

**Дорогие места [вывод]**
- M копирует карту задержек на каждый результат и пишет историю в `localStorage` на каждый узел: на 1000 узлов это тысяча копирований и синхронных записей.
- Запросы истории M читают все строки диапазона: [M: utils/db.ts](https://github.com/MetaCubeX/metacubexd/blob/6239a89f1199ff862e5845009d1bb87bda2d4982/packages/ui/utils/db.ts).
- Маршруты Z импортированы статически, главный chunk около 1,75 МиБ по комментарию в конфиге сборки. Для слабого роутера это медленный первый запуск.

**Схема для Meridian (React) [вывод]**
1. WebSocket → нормализация → внешнее хранилище (`Map` по id) → `useSyncExternalStore` с селекторами. Кадр соединений не должен проходить через контекст.
2. Неизменившиеся соединения сохраняют ту же ссылку, строки обёрнуты в `memo`.
3. Поток соединений открыт только если нужен видимому экрану или включённой истории.
4. Фильтр и сортировка один раз на кадр. При 5000+ строк — Web Worker, но только по результатам замера.
5. При сортировке по скорости замирание порядка при наведении, касании или прокрутке.
6. Графики пишут в кольцевой буфер вне React и рисуют на canvas; в скрытой вкладке не рисуют.
7. Разделы, графики, sankey и редактор загружаются лениво. Шрифты — системные.
8. Бюджет: стартовый JS ≤ 200 КБ gzip, вся поставка ≤ 2 МБ. Для сравнения, README Z указывает 7,81 МБ со шрифтами и 1,44 МБ без них.
9. Нагрузочный mock в CI: 1500 узлов, 150 групп, 2000 соединений, 1 кадр/с. Цель: обработка кадра < 50 мс при 4-кратном замедлении CPU.

## 5. Приоритеты для Meridian

### MUST
1. Подключение: свой origin автоматически, URL-параметры обеих панелей, несколько бэкендов, понятная причина отказа.
2. Работа по обычному HTTP и IPv6 без функций, требующих HTTPS; `base: './'` и hash-маршруты.
3. Прокси: поиск, сортировка, скрытие недоступных, все типы групп, `fixed` и возврат в авто, вложенные цепочки с защитой от циклов.
4. Тест задержки с пулом, прогрессом, отменой и URL на группу.
5. Провайдеры: трафик, срок, обновление, health-check.
6. Соединения: таблица и карточки, активные/закрытые, настройка колонок, детали, скорость по реальному интервалу.
7. Раздельные «Закрыть показанные» и «Закрыть все» с подтверждением.
8. Имена устройств по IP/CIDR во всех разделах.
9. Правила со счётчиками и безопасным переключением; логи с фильтром и паузой без потерь.
10. DNS-запрос, очистка кешей, режим, базовые настройки, перезапуск и обновление с подтверждением.
11. Виртуализация узлов, соединений, правил и логов с первого релиза.
12. Русский по умолчанию и английский; правильные склонения («1 узел, 2 узла, 5 узлов»).
13. Светлая, тёмная и системная темы; масштабирование, клавиатура, aria, сенсорные цели от 44 px.
14. Скрытие действий, которых нет в данной версии ядра.
15. Экспорт и импорт настроек без секретов, со списком изменений.

### SHOULD
1. История трафика в IndexedDB с честной подписью и сохранением после перезапуска.
2. Sankey с переходом к отфильтрованным соединениям.
3. Фасеты по региону и протоколу; папки при >20 группах.
4. Смена узла прямо из соединения и из правила.
5. Скорость на группе; закрытие старых соединений после смены узла.
6. Настройка карточек обзора; поиск по настройкам.
7. Свайп между разделами, нижняя панель, справка по клавишам `?`.
8. Экспорт соединений в CSV/JSON; PTR через `/dns/query`.
9. Синхронизация настроек через хранилище ядра, если оно поддерживается.
10. PWA с обновлением по согласию.
11. Sparkline, джиттер и успешность узла.

### COULD
1. Оценка качества узла с раскрытой формулой. Автовыбор только по явному включению.
2. Smart: веса, ранги, сброс.
3. Доска доступности с пометкой «не проверяет разблокировку».
4. Своя тема, CSS, фон; переназначение клавиш.
5. Преднастройка файлом рядом с панелью.
6. Проверка внешнего IP по согласию.

### Не делать
- Глобус 3D и встроенные тяжёлые шрифты.
- Редактор профилей, CRUD правил и правку DNS-секции: без агента они не работают.
- Поддержку sing-box и dae: Meridian рассчитан на Mihomo, а сам Z отказался от sing-box в 3.23.0 **[changelog]**.
