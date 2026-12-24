# Бот «Королевство ЗаМарочье» для MAX — Яндекс Cloud Function

Порт Телеграм-бота (bot/yandex) на API MAX: YandexGPT подбирает сказку по сообщению,
приходит аудио-отрывок, кнопки ведут в королевство и на сайт. Согласие на обработку
данных — кнопкой-callback или словом «согласна». Кризисные сообщения — ответ про 112.

## Деплой (проверено 2026-12-18)

- Функция: **zamarochie-max-bot**, id **d4ebkofboc6g3vfodv6v**, публичная.
- Версия: d4evumsqcf5hs1hc0dtk, nodejs22, index.handler, 256 МБ, таймаут 60 с.
- URL: https://functions.yandexcloud.net/d4ebkofboc6g3vfodv6v
- Проверка ИИ: `?test=<WEBHOOK_SECRET>&q=не могу уснуть` — ответ YandexGPT получен.
- Секреты: ~/Documents/Qwen/.qwen/tmp/zam-max-secrets.env (MAX_WEBHOOK_SECRET).
- BOT_TOKEN пока заглушка `pending` — заменить на токен нового бота из «MAX для партнёров».

## Особенности

- API MAX (platform-api2.max.ru) использует сертификат Минцифры. В zip вложен
  **rootca.pem** (Russian Trusted Root CA, скачан с gu-st.ru, действует до 2032).
  Проверка TLS не отключается; запасного «insecure» пути нет.
- Аудио в MAX нельзя отправить по URL: сначала `POST /uploads?type=audio` → {url, token},
  затем multipart-загрузка байтов (поле `data`) на url, затем вложение `{type:"audio", payload:{token}}`.
  Токены кешируются в RAM; при `?setup=` запускается фоновый прогрев всех отрывков (`?preupload=1`).
  Если сервер ещё обрабатывает файл (`attachment.not.ready`) — пауза 15 с и повтор.
- Вебхук отвечает мгновенно, обработка — отдельным вызовом `?bg=1` (как в Телеграм-порте).
- Память разговора и согласие — RAM, TTL 30 минут; теряется при холодном старте
  (в боевом Телеграм-боте сейчас так же). YDB можно подключить позже.
- Кнопки: link (королевство, мои сказки, купить), callback (согласие).
  Если задан BOT_USERNAME (мини-приложение MAX) — «Открыть королевство» становится open_app.

## Переменные окружения

| Переменная | Значение |
| --- | --- |
| BOT_TOKEN | токен бота из «MAX для партнёров» → Чат-боты → Интеграция |
| WEBHOOK_SECRET | секрет ≥16 символов (в zam-max-secrets.env) |
| YANDEX_API_KEY | API-ключ сервисного аккаунта (zam-yandex-api-key.json, поле secret) |
| YANDEX_FOLDER_ID | b1ggbg39b8apsojv7sei |
| PUBLIC_URL | https://functions.yandexcloud.net/d4ebkofboc6g3vfodv6v |
| BOT_USERNAME | по желанию: имя мини-приложения MAX |

## Подключение после получения токена

1. Обновить версию функции с реальным BOT_TOKEN (остальные переменные сохранить).
2. Открыть в браузере `https://functions.yandexcloud.net/d4ebkofboc6g3vfodv6v?setup=<WEBHOOK_SECRET>`
   — функция подпишется на события bot_started, message_created, message_callback.
3. В MAX нажать «Начать»: приветствие с постером → согласие → подбор сказки → отрывок.

## Деплой из этой папки

```
zip -j function.zip index.js package.json rootca.pem
yc serverless function version create --function-name zamarochie-max-bot \
  --runtime nodejs22 --entrypoint index.handler --memory 256m --execution-timeout 60s \
  --source-path function.zip --environment "BOT_TOKEN=...,WEBHOOK_SECRET=...,YANDEX_API_KEY=...,YANDEX_FOLDER_ID=b1ggbg39b8apsojv7sei,PUBLIC_URL=https://functions.yandexcloud.net/d4ebkofboc6g3vfodv6v"
```
