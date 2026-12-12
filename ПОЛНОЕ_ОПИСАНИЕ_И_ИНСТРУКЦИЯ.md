# NousLink — полное описание и инструкция

NousLink — Node.js шлюз к модели Nous `nous/welcome`, с hosted identity через Supabase Auth, личным кабинетом, OpenAI-compatible API и SQLite-хранилищем. Supabase отвечает за регистрацию, вход и подтверждение пользователя; NousLink хранит связь пользователя с API-ключом и начисленный баланс. Пароль никогда не поступает в NousLink.

## 1. Функции и ограничения

- Email/password регистрация и вход через Supabase Auth.
- Подсказка при повторной регистрации email; кнопка «Забыли пароль?» отправляет письмо восстановления, ссылка открывает форму нового пароля.
- Один связанный API-ключ на Supabase user ID; секрет выдаётся при создании/замене один раз, в базе хранится только salt+scrypt hash.
- Личный кабинет `/cabinet`: почта, активность ключа, сколько запросов доступно, прогресс и отсчёт до следующего начисления; выпуск/замена ключа и endpoint параметры.
- OpenAI-compatible endpoints `/v1/models` и `/v1/chat/completions`; поддержка SSE streaming.
- Единственный тариф `free`: 50 новых запросов в сутки. Баланс неиспользованных кредитов переносится без срока сгорания и без верхнего предела; каждый новый день UTC прибавляет ещё 50.
- Успешный chat completion списывает 1 кредит после полного ответа. Ошибки, таймаут очереди, обрыв ответа и SSE без `[DONE]` освобождают резерв. Конкурентные обращения резервируются транзакционно.
- Оплата и платные планы выключены.
- Регистрация: максимум 5 новых аккаунтов на IP в час. API: 120 `/v1/*` запросов на IP за минуту.
- Общий профиль/очередь Nous на все аккаунты; внешняя квота upstream общая и не контролируется NousLink.
- Админ-панель: управление ключами, регистрацией, owner prompt, логи, аудит, backup.
- SQLite хранит квоты/ключи/связь аккаунта; токены Nous и Tunnel хранятся в приватном data directory.

При запуске до следующей полуночи UTC пользователь получает первые 50 при выпуске ключа; при каждом наступившем daily renewal добавляется новый пакет, и остаток сохраняется.

### Особенность локального OpenCode

В проектном OpenCode config используется фиктивный `local-gateway`, разрешённый только для прямого loopback в обычном локальном режиме. Такой локальный запрос не привязан к онлайн аккаунту и не расходует его баланс (остаются IP limit и общая очередь). Для проверки персонального лимита используйте `nb_...` ключ. Online/tunnel режим отключает local bypass.

## 2. Требования и запуск

Нужны Windows 10/11, Node.js 22.13+, интернет; OpenCode CLI — только для старта OpenCode. Внешних npm-зависимостей нет.

### Настройка Supabase Auth

1. Создайте проект Supabase и включите Email provider в Authentication.
2. Настройте email confirmation и SMTP в соответствии с политикой вашего продукта. Если confirmation включён, пользователь сначала проверяет почту и лишь потом входит.
3. В Authentication URL Configuration добавьте Redirect URLs `http://127.0.0.1:8787/cabinet` и `http://localhost:8787/cabinet`. При публикации добавьте точный адрес `https://ваш-домен/cabinet`, а Site URL установите на корень публичного сайта `https://ваш-домен`. NousLink явно передаёт callback `/cabinet` при регистрации. В подключённом проекте Supabase Site URL пока остаётся `http://localhost:3000` и используется только как запасной адрес.
4. Скопируйте `env.example.bat` как `env.local.bat`.
5. В `env.local.bat` установите `SUPABASE_URL` и публичный `SUPABASE_ANON_KEY` (anon/publishable key). Не используйте secret/service-role key. NousLink передаёт публичный ключ в браузер и проверяет access token запросом к Supabase Auth `/auth/v1/user`.

Провайдер signup/signin обслуживается напрямую Supabase Auth REST API. Сервер NousLink повторно проверяет access token онлайн перед выдачей ключа и каждым запросом кабинета. Если Supabase недоступен, новые операции кабинета завершаются ошибкой, но уже выпущенные `nb_...` ключи продолжают работать через API до отдельной блокировки.

### Локально

1. Запустите `start_nouslink.bat`.
2. Откройте `http://127.0.0.1:8787/cabinet` (или главную страницу и нажмите «Кабинет»).
3. Создайте аккаунт, подтвердите email, если Supabase это запросит, войдите. Для уже зарегистрированного email кабинет предложит войти или восстановить пароль.
4. Нажмите «Получить ключ», сохраните секрет из окна. Он больше не отображается в кабинете; если потерян — используйте замену ключа.
5. Подключите клиента: base URL `http://127.0.0.1:8787/v1`, model `nous/welcome`, Bearer key.
6. Для OpenCode используйте `start_project.bat`; при необходимости настройте `OPENCODE_CLI`. Флаг `-NoOpenCode` запускает только шлюз.

Для полного перезапуска служб NousLink запустите `restart_nouslink.bat`. Скрипт перезапускает gateway и, если он был активен, Cloudflare Tunnel. Данные, ключи и квоты сохраняются. Открытое окно OpenCode скрипт не закрывает.

Для первой модели Nous может запросить браузерную проверку. `start_nouslink.bat` запускает loopback-only gateway на 8787. `npm start` также запускает сервер, host/port настраиваются `BOSS_HOST` и `BOSS_PORT`.

### Публично через HTTPS reverse proxy

Задайте `BOSS_ADMIN_TOKEN` случайным значением минимум 32 символа в `env.local.bat`. Настройте TLS reverse proxy к loopback порту 8787, разрешите снаружи только HTTPS и закройте прямой вход на 8787. Затем запустите `start_nous_server_online.bat`.

```caddyfile
api.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

Адрес публичного кабинета и Supabase redirect URL должен соответствовать настоящему HTTPS hostname. Не публикуйте ключи через HTTP.

### Cloudflare Tunnel

Задайте сильный `BOSS_ADMIN_TOKEN`, запустите `start_cloudflare_tunnel.bat`. При отсутствии cloudflared скрипт скачивает официальный Windows binary и сверяет SHA-256. Используется trycloudflare quick tunnel либо настроенный named tunnel. Скрипт создаёт API-ключ и локальный файл с параметрами подключения; он содержит секретный ключ. Установите Supabase Redirect URL и Site URL для фактического HTTPS hostname, если используете постоянный named tunnel. Остановка — `stop_cloudflare_tunnel.bat`.

## 3. Кабинет и ключи

`/cabinet` запрашивает публичные значения Supabase URL и anon key у `/auth/config`. Регистрация/вход выполняются через `/auth/v1/signup` и `/auth/v1/token`; пароль не отправляется API NousLink. Supabase access token остаётся в `sessionStorage`, обновляется refresh token. На сервере проверяется через Auth API, а не только доверяется объекту браузерной сессии.

Ссылка «Забыли пароль?» отправляет запрос Supabase Auth `/auth/v1/recover` с разрешённым Redirect URL `/cabinet`. Ответ всегда нейтральный: Supabase не раскрывает, существует ли адрес. После перехода из письма кабинет показывает форму нового пароля и отправляет его Supabase Auth `/auth/v1/user` в авторизованной recovery-сессии. При повторной регистрации с подтверждённым email Supabase может вернуть пустой список identities; тогда кабинет предлагает войти или сбросить пароль. Если провайдер скрывает признак, кабинет показывает общую инструкцию проверить почту или войти/восстановить пароль.

После успешного онлайн входа «Получить ключ» вызывает `POST /register` с Supabase bearer token. NousLink создаёт ключ и привязывает `user.id` к key ID. Полный API secret возвращается один раз. В кабинете нельзя восстановить забытый секрет. «Выпустить новый ключ» вызывает `POST /cabinet/key/rotate`; предыдущий ключ отзывается, пользовательская связь и накопленный баланс переносятся на новый ключ.

Кабинет обновляет остаток с сервера и показывает timer до следующего полуночного UTC начисления. После таймера страница заново загружает сумму. Баланс вычисляется так: предыдущий доступный остаток минус успешно завершённые обращения плюс все начисления по 50 кредитов, наступившие с момента создания/учёта следующего renewal. Неиспользованные кредиты не истекают. Верхний предел не задан.

## 4. API и маршруты

| Метод/путь | Авторизация | Функция |
|---|---|---|
| `GET /` или `/landing` | Публично | Лендинг |
| `GET /cabinet` | Публично отдаётся HTML | Кабинет; операции требуют Supabase session |
| `GET /auth/config` | Публично | Supabase URL и публичный anon key |
| `POST /register` | Supabase access token | Создать связанный NousLink API-ключ |
| `GET /cabinet/data` | Supabase access token | Профиль, остаток и время следующего начисления |
| `POST /cabinet/key/rotate` | Supabase access token | Перевыпустить собственный ключ |
| `GET /plans` | Публично | Единственный `free` plan и billing status |
| `GET /account` | NousLink API key | План, usage и balance |
| `GET /v1/models` | NousLink API key | Модель `nous/welcome` |
| `POST /v1/chat/completions` | NousLink API key (либо local-gateway loopback) | OpenAI-compatible completion/SSE |
| `GET /health`, `/ready` | Публично | Состояние процесса/локального токена |
| `/admin` | HTML публичен, API требует админ-токен | Админ-панель |
| `/admin/*` | `BOSS_ADMIN_TOKEN` | Управление и аудит |
| `POST /checkout`, платежные webhooks | Платёжная часть выключена | `503 billing_unavailable` |
| `/connect`, `/connect-data` | Только прямой локальный доступ в локальном режиме | Данные настройки клиента; отключено для публичного режима |

Пример запроса:

```bash
curl https://ваш-домен/v1/chat/completions \
  -H 'Authorization: Bearer ВАШ_NOUSLINK_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{"model":"nous/welcome","messages":[{"role":"user","content":"Привет!"}]}'
```

API key не равен Supabase bearer token: первый используется в AI-клиентах, второй — только в кабинете/выдаче ключа. Chat body ограничен 1 МиБ; upstream timeout настраивается и по умолчанию 120 секунд. Повтор upstream 429 до 3 попыток, cooldown до 45 сек.

## 5. Админ-панель

Откройте `/admin`, введите `BOSS_ADMIN_TOKEN`. Токен хранится в `sessionStorage` вкладки.

- обзор: число ключей, запросы, активный free plan, статус online auth;
- ключи: поиск, фильтр, CSV export, создание, включение/отключение, замена;
- регистрация: переключатель публичного signup;
- owner prompt: общий системный prompt добавляется ко всем пользовательским запросам; максимум 20 000 символов;
- журнал: последние 200 строк;
- аудит: последние 200 действий;
- backup SQLite.

Пользователей Supabase администратор управляет в Supabase Dashboard. Блокировка Supabase не отключает уже выпущенный API key автоматически; отключите и этот ключ из NousLink Admin, если нужно прекратить inference.

Admin API: `GET /admin/stats`, `/admin/keys`, `/admin/payments`, `/admin/logs`, `/admin/env`, `/admin/prompt`, `/admin/audit`; `POST /admin/key/create`, `/admin/key/update`, `/admin/key/rotate`, `/admin/registration`, `/admin/prompt`, `/admin/backup`.

## 6. Ограничения и настройки

`config.json` текущей сборки содержит только `plans.free` (`requestsPerDay: 50`) и `billing.enabled: false`.

- `registration.enabled`: разрешить/запретить создание новых связанных ключей (админ-панель).
- `registration.maxPerIpPerHour`: 5 новых регистраций в час с IP.
- `registration.trustCloudflareIpHeader`: разрешает учитывать `CF-Connecting-IP`, только если дополнительно задано `BOSS_TRUST_CLOUDFLARE_IP=1`. Tunnel-скрипт включает эту переменную сам; при ручном запуске задавайте её только за Cloudflare proxy и закрывайте прямой доступ к порту.
- `security.requestsPerIpPerMinute`: 120 обращений к `/v1/*` в минуту с IP.
- `security.authChecksPerIpPerMinute`, `authFailuresPerIpPer15Min`: защита API-key auth от перебора.
- `security.upstreamTimeoutMs`: 120000 мс.
- `security.allowedOrigins`, `allowedHosts`: CORS allowlist, по умолчанию пустой.

Настройки провайдера задаются в `env.local.bat`:

| Переменная | Значение |
|---|---|
| `SUPABASE_URL` | Project URL Supabase |
| `SUPABASE_ANON_KEY` | публичный ключ Supabase, никогда service-role key |
| `BOSS_ADMIN_TOKEN` | владелец; обязателен online/tunnel, минимум 32 символа |
| `BOSS_HOST`, `BOSS_PORT` | bind host/port; обычно скрипт выставляет сам |
| `BOSS_NODE` | путь Node.js, если не найден в PATH |
| `OPENCODE_CLI` | путь OpenCode CLI |
| `CLOUDFLARED_EXE` | необязательный путь `cloudflared.exe` |
| `NOUSBRIDGE_DATA_DIR` | override private data directory; старое имя переменной сохранено |

## 7. Data, безопасность и backups

По умолчанию данные в `%LOCALAPPDATA%\NousLink\data`:

- SQLite `nouslink.sqlite`: соли/хэши API ключей, аккаунты, mapping Supabase user ID → key ID, баланс/резервации, регистрации, аудит;
- `nous-session.json`: секреты upstream Nous;
- Tunnel `connect-key.json`, `connect-data.json`, `connect-details.html`: API-key в открытом виде;
- `logs\gateway.log`: JSON логи, ротация около 5 МиБ, до 3 архивов;
- `backups\`: SQLite snapshots и импортные резервные данные.

Локальный `env.local.bat` копируется в защищённый каталог. Windows ACL даёт доступ текущему пользователю и SYSTEM. Не публикуйте `.env`, `env.local.bat`, session/key/tunnel файлы, лог-каталог и базу.

Резервная копия: `npm run backup`. Восстановить при остановленном сервере: `npm run restore -- "C:\путь\backup.sqlite"`. Проверяется integrity, перед заменой делается копия текущего состояния. При graceful shutdown шлюз сам пытается сделать snapshot.

## 8. Диагностика

- Кабинет сообщает, что Supabase не настроен: заполните URL и anon key, перезапустите процесс.
- Signup просит проверить почту: подтвердите адрес, проверьте Supabase SMTP и Redirect URLs.
- Кабинет получает `401`: session истекла/отозвана; войдите заново.
- `502 auth_provider_unavailable`: проверьте доступ gateway к Supabase, URL и DNS.
- `429 quota_exceeded`: баланс закончился. Таймер сообщает следующее начисление; оно добавит 50, остаток не пропадает.
- `429 rate_limit_exceeded`: соблюдайте `Retry-After` и снизьте частоту с данного IP.
- `401 invalid_api_key`: используйте именно NousLink API secret; проверьте, не отозван ли он.
- `502 nous_challenge`/`nous_auth`: пройдите/повторите браузерную проверку Nous.
- `502 nous_error` или `429 nous_rate_limited`: upstream временно недоступен/ограничивает запросы; журнал в `logs\gateway.log`.
- `503 auth_not_configured`: переменные Supabase отсутствуют либо URL не HTTPS в публичном режиме.
- `refusing public exposure`: online/tunnel launch не получил сильный `BOSS_ADMIN_TOKEN`.
- Не найден `node:sqlite`: требуется Node.js 22.13+.

## 9. Проверка

```bat
npm run check
npm test
npm run release:check
```

Полный backend API работает без внешних npm dependencies. Настоящие регистрации/логины, email, Supabase redirect и upstream Nous требуют доступного Supabase project и реальных настроек `env.local.bat`; без пользовательских Supabase URL/key online auth включён не будет.
