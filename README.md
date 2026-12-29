# Meridian

[English](#english) · [Скачать](https://github.com/alekoren/meridian/releases/latest)

Панель управления ядром [Mihomo](https://github.com/MetaCubeX/mihomo) для компьютера, планшета и телефона. Статические файлы: сервер не нужен, интернет для работы самой панели не нужен, обращается она только к вашему ядру. Исключение одно: проверка IP на обзоре, её запускаете вы сами.

Проверялась в Chromium с запущенным Mihomo 1.19.36; совместимость с alpha-148bb6b сверена по исходникам. Все экраны также открывались в движках Firefox и WebKit при ширине 390, 768 и 1440 пикселей. На настоящих телефонах и в самом Safari панель не проверялась. На старых ядрах недоступные функции не показываются или объясняются.

![Обзор](docs/screens/overview.png)

| Телефон | Телефон, тёмная тема | Планшет |
|---|---|---|
| ![Соединения на телефоне](docs/screens/phone-connections.png) | ![Прокси на телефоне](docs/screens/phone-proxies-dark.png) | ![Устройства на планшете](docs/screens/tablet-dark.png) |

Ещё снимки: [прокси](docs/screens/proxies-dark.png), [соединения](docs/screens/connections.png), [трафик](docs/screens/traffic.png), [обзор на телефоне](docs/screens/phone-overview.png). Все данные на снимках вымышлены.

## Что умеет

- **Прокси.** Группы с полной цепочкой до узла, закрепление и возврат к автовыбору, проверка задержки с прогрессом и остановкой, подписки с остатком трафика и сроком.
- **Соединения.** Живой список с поиском, фильтрами и группировкой, закрытие показанных отдельно от закрытия всех, готовое правило YAML из соединения.
- **Устройства.** Имена вместо адресов, одно устройство на несколько адресов, куда и через что оно ходит.
- **Диагностика.** Почему сайт идёт этим маршрутом, запрос DNS через ядро, проверка сервисов через узел, список того, что не открылось, отчёт без секретов и адресов.
- **Трафик.** История по дням, устройствам, сайтам и узлам, схема потоков.
- **Правила и журнал.** Срабатывания, временное отключение правила, журнал с паузой без потери строк.
- **Ядро.** Режим, TUN, порты, кэши, базы, перезапуск. Временные изменения собираются в YAML, который можно перенести в конфиг.
- **Удобство.** Русский и английский, светлая, тёмная и чёрная темы, поиск по Ctrl K, режим «Только просмотр», общие настройки для всех браузеров.

## Установка на роутер

1. Скачайте `meridian.zip` со страницы [Releases](../../releases).
2. Распакуйте его в папку рядом с конфигом, например `/opt/etc/mihomo/meridian`. Внутри должен лежать `index.html`.
3. Укажите в `config.yaml`:

   ```yaml
   external-controller: 192.168.1.1:9090   # адрес роутера в домашней сети
   external-ui: meridian
   secret: "длинный-случайный-пароль"
   ```

   Не открывайте этот порт в интернет. Путь считается от папки конфигурации ядра. Папки за её пределами ядро отклоняет, пока они не добавлены в `SAFE_PATHS`.
4. Перезапустите ядро: для `external-ui` перечитывания конфига недостаточно.
5. Откройте `http://адрес-роутера:9090/ui/` и введите секрет.

На телефоне добавьте страницу на главный экран, и панель будет открываться как приложение.

### Автоматическая загрузка

Ядро умеет скачать панель само. Укажите новую или пустую папку и перезапустите ядро:

```yaml
external-ui: meridian
external-ui-url: "https://github.com/alekoren/meridian/releases/latest/download/meridian.zip"
```

Ядру нужен доступ к GitHub. Если папка `external-ui` пуста, а `external-ui-url` не указан, ядро скачает другую панель.

### Обновление

Перезапуск ядра сам по себе панель не обновляет.

- **Вручную.** Удалите содержимое папки панели и распакуйте туда новый `meridian.zip`.
- **Автоматически,** если указан `external-ui-url`. Удалите содержимое папки `external-ui` и перезапустите ядро: оно скачает новую версию.

Если в папке `external-ui` лежит ещё одна панель, обновляйте вручную и её файлы не трогайте: сама загрузка срабатывает только для пустой папки. Команда ядра `POST /upgrade/ui` тоже обновляет панель, но стирает всю папку `external-ui` вместе с соседними панелями, а без `external-ui-url` ставит другую панель.

### Рядом с другой панелью

Распакуйте архив в подпапку `meridian` внутри папки, указанной в `external-ui`. Прежняя панель останется на `/ui/`, Meridian откроется на `http://адрес-роутера:9090/ui/meridian/`. Менять конфиг и перезапускать ядро не нужно. Если обновление прежней панели заменит папку целиком, распакуйте Meridian заново.

### Подключение ссылкой

`http://адрес:9090/ui/?hostname=192.168.1.1&port=9090&secret=пароль`. Секрет сразу убирается из адресной строки, но сама ссылка остаётся в истории браузера: на чужом или общем устройстве вводите секрет вручную. Знаки `+`, `&`, `#` и `%` в секрете замените кодами `%2B`, `%26`, `%23` и `%25` или возьмите секрет из латинских букв и цифр. Если в браузере уже сохранено другое ядро, панель спросит, прежде чем подключиться по ссылке к новому адресу.

## Что важно знать

- Настройки ядра, изменённые из панели, живут до его перезапуска. API Mihomo не умеет писать в файл конфигурации.
- История трафика пишется в браузере и только пока панель открыта.
- Имена устройств задаёте вы: ядро знает только адреса.
- Панель на HTTPS не может обратиться к ядру по HTTP, это запрет браузера. Открывайте панель с роутера.
- Успешная проверка сервиса означает, что сервер ответил через узел. Доступность аккаунта или региона она не доказывает.
- «Только просмотр» защищает от случайных нажатий, а не от злоумышленника. Секрет обязателен.

## Разработка

```bash
npm ci
npm run mock          # имитатор ядра: порт 9090, секрет demo
npm run dev           # http://localhost:5173/?hostname=127.0.0.1&port=9090&secret=demo
npm test
npm run build         # dist/
npm run build:demo    # dist-demo/: панель с вымышленным ядром внутри браузера
npm run release       # release/meridian.zip
```

- [docs/API.md](docs/API.md): справочник по API Mihomo, составленный по исходникам.
- [docs/research](docs/research): разбор существующих панелей и запросов пользователей.
- [docs/CONTRACT.md](docs/CONTRACT.md): правила для экранов.

## Благодарности и лицензия

Идеи изучены у metacubexd, zashboard, yacd, Yacd-meta, neko-master, Clash Verge Rev и других; код написан заново. Лицензия [MIT](LICENSE). Сторонние компоненты и шрифты: [public/THIRD-PARTY.txt](public/THIRD-PARTY.txt).

## English

A dashboard for the [Mihomo](https://github.com/MetaCubeX/mihomo) core on desktop, tablet and phone. It is a set of static files that talks only to your core, except for the IP check on Overview, which you start yourself. The interface is available in English and Russian.

**Automatic install.** Add this to `config.yaml`, using a new or empty folder, then restart the core:

```yaml
external-controller: 192.168.1.1:9090   # LAN address of the router
external-ui: meridian
external-ui-url: "https://github.com/alekoren/meridian/releases/latest/download/meridian.zip"
secret: "a-long-random-password"
```

Open `http://router-address:9090/ui/` and enter the secret. Do not expose this port to the internet.

**Manual install.** Download `meridian.zip` from [Releases](https://github.com/alekoren/meridian/releases/latest) and unpack it into the `external-ui` folder.

**Update.** Restarting the core does not update the dashboard by itself. Delete the contents of the dashboard folder, then unpack the new `meridian.zip` there, or, if `external-ui-url` is set, restart the core and it downloads the new version. If another dashboard is kept in the `external-ui` folder, update by unpacking and leave its files alone: the core downloads only into an empty folder. The core's `POST /upgrade/ui` also updates, but it erases the whole `external-ui` folder, including neighbouring dashboards, and installs a different dashboard when `external-ui-url` is not set.

**Next to another dashboard.** Unpack it into a `meridian` subfolder of the current `external-ui` folder and open `/ui/meridian/`. No config change or restart is needed.

**Login link.** `http://address:9090/ui/?hostname=192.168.1.1&port=9090&secret=password`. The secret is removed from the address bar at once, but the link stays in the browser history, so type the secret by hand on a shared device. Write `+`, `&`, `#` and `%` in a secret as `%2B`, `%26`, `%23` and `%25`, or use only letters and digits.

Tested in Chromium with Mihomo 1.19.36. Every screen was also opened in the Firefox and WebKit engines at 390, 768 and 1440 px. Physical phones and Safari itself have not been tested. Core settings changed in the panel last until the core restarts.
