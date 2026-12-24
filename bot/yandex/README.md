# Деплой бота «Замарочье» в Яндекс Cloud (Function + YandexGPT)

Порт Cloudflare-воркера. Вся обработка и хранение ПД — в РФ (152-ФЗ, локализация).
Код: `index.js` · зависимости: `package.json` (ydb-sdk) · база: `schema.sql`.

> Личные входы (yc init, консоль, API-ключи) выполняет Нина сама; токены и ключи в чат не передаются.
> Код, сборку и деплой через yc делает ассистент после входа Нины. Живая проверка — после деплоя.

---

## Часть 1. Что делает Нина (один раз)

### 1. Вход в Яндекс Cloud
В Терминале:
```
~/yandex-cloud/bin/yc init
```
Браузерный вход, выбрать каталог (folder). Токен остаётся в Терминале.

### 2. Сервисный аккаунт для функции
Консоль → IAM → Сервисные аккаунты → Создать (имя `zamarochie-bot`). Роли на каталог:
- `ai.languageModels.user` — доступ к YandexGPT;
- `editor` (или `ydb.editor`) — доступ к базе YDB;
- `serverless.functions.invoker` — чтобы функцию можно было вызвать по URL.

### 3. База YDB (serverless)
Консоль → Yandex Database → Создать базу → **Serverless** (имя `zamarochie-bot`).
После создания открыть «SQL» / «Редактор запросов» и выполнить `schema.sql` (таблица `bot_sessions` + TTL 30 минут).
Записать **Endpoint** и **Database** (путь вида `/ru-central1/b1g…/etn…`) — понадобятся для переменных функции.

### 4. API-ключ YandexGPT
Консоль → IAM → API-ключи → Создать API-ключ → сервисный аккаунт `zamarochie-bot`.
Скопировать ключ (показывается один раз) — передать ассистенту **не в чат**, а задать в переменных функции (шаг 6) или через Lockbox.
Записать **Folder ID** (идентификатор каталога, виден в консоли / `yc config list`).

### 5. Токен бота и секрет
- `BOT_TOKEN` — токен боевого бота от @BotFather (тот же, что у Cloudflare-версии).
- `WEBHOOK_SECRET` — любое слово латиницей/цифрами ≥16 символов (придумать).

---

## Часть 2. Что делает ассистент (после входа Нины)

### 6. Создать функцию
Node.js 22, точка входа `index.handler`, таймаут **60 с**, память **256 МБ**, сервисный аккаунт `zamarochie-bot`.
Переменные окружения функции:
```
BOT_TOKEN=<токен>
WEBHOOK_SECRET=<секрет>
YANDEX_API_KEY=<API-ключ>
YANDEX_FOLDER_ID=<folder id>
YDB_ENDPOINT=grpcs://ydb.serverless.yandexcloud.net:2135
YDB_DATABASE=<путь базы>
YDB_METADATA_CREDENTIALS=1
```
`YDB_METADATA_CREDENTIALS=1` включает авторизацию через сервисный аккаунт функции (метаданные).

### 7. Сборка и деплой
```
cd bot/yandex
npm install --omit=dev
zip -r function.zip index.js package.json node_modules
~/yandex-cloud/bin/yc serverless function version create \
  --function-name=zamarochie-bot \
  --runtime nodejs22 --entrypoint index.handler \
  --memory 256m --execution-timeout 60s \
  --service-account-name zamarochie-bot \
  --source-path function.zip \
  --environment BOT_TOKEN=...,WEBHOOK_SECRET=...,YANDEX_API_KEY=...,YANDEX_FOLDER_ID=...,YDB_ENDPOINT=...,YDB_DATABASE=...,YDB_METADATA_CREDENTIALS=1
```
(Секреты подставляются из Lockbox/переменных, не из чата.)

### 8. Сделать функцию публичной и привязать вебхук
Консоль: функция → «Публичная функция» (доступ без аутентификации). Получить URL.
Привязать вебхук Telegram (заменит Cloudflare):
```
https://functions.yandexcloud.net/<id>?setup=<WEBHOOK_SECRET>&url=https://functions.yandexcloud.net/<id>
```
Ответ «Готово! Бот подключён. YandexGPT подключён…».

### 9. Проверка
- ИИ: `https://functions.yandexcloud.net/<id>?test=<WEBHOOK_SECRET>&q=не могу уснуть` → ответ YandexGPT с меткой [[N]].
- Живой диалог в Telegram: /start → согласие → «не могу уснуть» → подбор + отрывок.
- Логи функции: консоль → функция → Логи (или `yc serverless function logs`).

### 10. Отключить Cloudflare-версию
После успешной проверки удалить вебхук Cloudflare (он уже перезаписан на Яндекс) и задеактивировать воркер, чтобы два бота не отвечали одновременно. Старый `bot/telegram/index.js` (мёртвый код с «Ночным настройщиком») удалить — с отдельного подтверждения Нины.

---

## Замечания
- **Cold starts:** согласие и история живут в YDB (30 мин), а не в оперативной памяти — поэтому не теряются при холодном старте функции. Если YDB не настроена, бот работает в запасном режиме RAM (согласие может сбрасываться при холодном старте).
- **Политика:** текст согласия в боте и политика (файл 03 пакета РКН) обновлены: «разговор хранится в защищённой базе в России не более 30 минут». Это соответствует фактическому хранению в YDB.
- **Баг исправлен:** кнопки «Купить на сайте» вели на `sweetly-organic-geranium.tilda.ws` — теперь на `zamarochie.ru/#skazki`.
- **YDB SDK:** используется классический `ydb-sdk` v5 (API сверен по официальным примерам v5: `driver.tableClient.withSession`, `executeQuery`, `getCredentialsFromEnv`, `withRetries`).
- Если cold starts всё равно мешают — запасной вариант: постоянный Node-процесс на VPS в РФ (логика та же).