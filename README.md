# Alice Selfhost

Alice Selfhost - локальный голосовой мост между приватным навыком Алисы, LLM-провайдером и локальными действиями вроде Home Assistant. Станция используется как микрофон и, в inline-режиме, как колонка для ответа. Вся логика живет на вашей машине.

## Что умеет

- Принимать запросы из навыка Яндекс Диалогов через HTTPS webhook.
- Отвечать через Groq, OpenRouter, OpenAI, Ollama или mock-режим.
- Возвращать ответ прямо в навык Алисы или озвучивать его на ПК.
- Управлять Home Assistant через безопасный whitelist команд.
- Выполнять параметризованные команды для Android TV, например поиск на YouTube, Кинопоиске и Яндекс Музыке.
- Запускаться и переключаться через Windows `.exe`-контроллер.
- Работать с Home Assistant в Docker внутри WSL.

## Стек

- Node.js 24+ и Express - основной webhook/API сервер.
- Yandex Dialogs / Alice Skill - голосовой вход и TTS на колонке.
- Groq/OpenRouter/OpenAI/Ollama - LLM-провайдеры.
- Windows SAPI - локальная озвучка через колонки ПК.
- Home Assistant - слой управления умным домом.
- Docker Engine в WSL2 - запуск Home Assistant.
- .NET 10 - консольный Windows-контроллер `AliceSelfhostControl.exe`.
- Cloudflare Tunnel - публичный HTTPS endpoint для Яндекс Диалогов.

## Архитектура

```text
Яндекс Станция
  -> Алиса распознает речь
  -> приватный навык Яндекс Диалогов
  -> Cloudflare HTTPS tunnel
  -> локальный Node webhook
  -> whitelist Home Assistant команд или LLM
  -> ответ обратно в навык / звук на ПК
```

Home Assistant команды выполняются до обращения к LLM. Это сделано специально: модель не получает произвольный доступ к дому, а только может попасть в заранее описанные команды.

Начиная с `v3`, в проекте есть быстрый гибридный роутинг команд:

1. Сначала проверяются точные команды и шаблоны из `smart-home.commands.json`.
2. Если точного совпадения нет, включается keyword-gate для фраз, похожих на управление телевизором или медиапоиск.
3. Только такие подозрительные фразы отправляются в локальную `Gemma 4 E4B` через Ollama для распознавания намерения.
4. Обычные вопросы без признаков управления сразу уходят во внешний чат-провайдер, например Groq.

Это уменьшает среднюю задержку ответа: локальная модель не вызывается на каждый пользовательский запрос.

## Документация

- Основная настройка и повседневная эксплуатация: этот `README`.
- Подробный named tunnel гайд: [docs/CLOUDFLARE_TUNNEL_RU.md](</C:/Users/fackt/Documents/open claw alice/docs/CLOUDFLARE_TUNNEL_RU.md>).

## Установка

### 1. Node.js

Поставьте Node.js 24+ и зависимости:

```powershell
npm install
```

### 2. Настройки окружения

Создайте `.env`:

```powershell
Copy-Item .env.example .env
```

Минимальная конфигурация для Groq:

```env
PORT=3030
CLOUDFLARE_TUNNEL_MODE=named
CLOUDFLARE_TUNNEL_HOSTNAME=alice.example.com
CLOUDFLARE_TUNNEL_TOKEN=your_cloudflare_tunnel_token
AI_PROVIDER=groq
GROQ_API_KEY=gsk_your_key_here
GROQ_MODEL=llama-3.1-8b-instant
YANDEX_REPLY_MODE=inline
YANDEX_INLINE_TIMEOUT_MS=7600
SPEAK_INLINE_RESPONSES=false
WEBHOOK_TOKEN=replace_with_random_secret
```

Конфигурация для гибридного режима с Groq для обычных ответов и локальной Gemma для распознавания команд:

```env
AI_PROVIDER=groq
GROQ_API_KEY=gsk_your_key_here
GROQ_MODEL=qwen/qwen3-32b

INTENT_ROUTER_ENABLED=true
INTENT_ROUTER_OLLAMA_BASE_URL=http://127.0.0.1:11434
INTENT_ROUTER_OLLAMA_MODEL=gemma4:e4b
INTENT_ROUTER_TIMEOUT_MS=3500
INTENT_ROUTER_MAX_TOKENS=220
```

`.env` не должен попадать в Git.

### 3. Запуск сервера

```powershell
npm start
```

Проверка:

```powershell
Invoke-WebRequest http://127.0.0.1:3030/health -UseBasicParsing
```

## HTTPS webhook для Алисы

Яндекс Диалоги требуют публичный HTTPS URL. Для постоянного адреса лучше использовать Cloudflare named tunnel в remotely-managed режиме.

Коротко: в webhook навыка идет `WEBHOOK_TOKEN`, а не `CLOUDFLARE_TUNNEL_TOKEN`.
Полный пошаговый сценарий с доменом, nameserver'ами и route вынесен в [docs/CLOUDFLARE_TUNNEL_RU.md](</C:/Users/fackt/Documents/open claw alice/docs/CLOUDFLARE_TUNNEL_RU.md>).

### Рекомендуемый вариант: named tunnel

1. Откройте Cloudflare Dashboard и перейдите в `Networking -> Tunnels`.
2. Создайте tunnel для этого проекта.
3. Добавьте public hostname, который будет смотреть на `http://127.0.0.1:3030`.
4. В `Add a replica` скопируйте tunnel token.
5. Запишите в `.env`:

```env
CLOUDFLARE_TUNNEL_MODE=named
CLOUDFLARE_TUNNEL_HOSTNAME=alice.example.com
CLOUDFLARE_TUNNEL_TOKEN=your_cloudflare_tunnel_token
```

После этого контроллер и ручной запуск будут использовать постоянный адрес:

```text
https://alice.example.com/yandex-webhook?token=replace_with_random_secret
```

Токен tunnel нельзя коммитить в Git.

### Запасной вариант: quick tunnel

Если named tunnel еще не настроен, можно временно поднять quick tunnel:

```powershell
cloudflared tunnel --url http://127.0.0.1:3030 --no-autoupdate
```

Cloudflare покажет URL вида:

```text
https://example.trycloudflare.com
```

Webhook для навыка:

```text
https://example.trycloudflare.com/yandex-webhook?token=replace_with_random_secret
```

Токен в URL должен совпадать с `WEBHOOK_TOKEN` в `.env`.

## Настройка навыка Алисы

1. Создайте навык в [Яндекс Диалогах](https://dialogs.yandex.ru/developer/).
2. Тип доступа: приватный.
3. Backend: webhook.
4. URL backend: публичный Cloudflare URL из предыдущего раздела.
5. Добавьте русское активационное имя, например `личный терминал`.
6. Отправьте приватный навык на публикацию/автомодерацию.
7. Запуск с колонки:

```text
Алиса, запусти навык личный терминал
```

## Режимы ответа

Ответ через Яндекс Станцию:

```env
YANDEX_REPLY_MODE=inline
YANDEX_INLINE_TIMEOUT_MS=7600
SPEAK_INLINE_RESPONSES=false
```

Ответ через колонки ПК:

```env
YANDEX_REPLY_MODE=background
SPEAK_ENABLED=true
```

В inline-режиме сервер ждет LLM до таймаута. Если модель не успела, навык возвращает короткую fallback-фразу.

## Провайдеры LLM

### Groq

```env
AI_PROVIDER=groq
GROQ_API_KEY=gsk_your_key_here
GROQ_MODEL=llama-3.1-8b-instant
```

### OpenRouter

```env
AI_PROVIDER=openrouter
OPENROUTER_API_KEY=sk-or-your-key
OPENROUTER_MODEL=openrouter/free
```

OpenRouter free tier может быть нестабилен и уходить в rate limit.

### OpenAI

```env
AI_PROVIDER=openai
OPENAI_API_KEY=sk-your-key
OPENAI_MODEL=gpt-4.1-mini
```

Подписка ChatGPT не является API-бюджетом.

### Ollama

```env
AI_PROVIDER=ollama
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=llama3.1
```

### Локальный intent router на Gemma

Если вы хотите, чтобы обычные вопросы шли в быстрый внешний провайдер, а локальная модель использовалась только для свободных формулировок команд, включите:

```env
INTENT_ROUTER_ENABLED=true
INTENT_ROUTER_OLLAMA_BASE_URL=http://127.0.0.1:11434
INTENT_ROUTER_OLLAMA_MODEL=gemma4:e4b
INTENT_ROUTER_TIMEOUT_MS=3500
INTENT_ROUTER_MAX_TOKENS=220
```

В этом режиме проект работает так:

- точные команды и шаблоны срабатывают без LLM;
- команды, похожие на управление телевизором, YouTube, Кинопоиском или Яндекс Музыкой, при необходимости уточняются через локальную Gemma;
- все остальные запросы сразу уходят в `AI_PROVIDER`.

## Home Assistant

Home Assistant запускается в WSL Docker Engine. Docker Desktop не обязателен.

### Запуск WSL keepalive

WSL может засыпать, если нет активного процесса. Держите keepalive:

```powershell
Start-Process wsl.exe -ArgumentList '-d','Ubuntu','--exec','sleep','999999' -WindowStyle Hidden
```

### Запуск Home Assistant

```powershell
wsl -d Ubuntu -- sh -lc "mkdir -p ~/alice-home-assistant/config && docker run -d --name home-assistant --restart unless-stopped --privileged -p 8123:8123 -e TZ=Asia/Yekaterinburg -v ~/alice-home-assistant/config:/config ghcr.io/home-assistant/home-assistant:stable"
```

После запуска откройте:

```text
http://127.0.0.1:8123
```

Создайте пользователя, затем long-lived token:

```text
Profile -> Security -> Long-Lived Access Tokens
```

Добавьте в `.env`:

```env
SMART_HOME_ENABLED=true
HOME_ASSISTANT_URL=http://127.0.0.1:8123
HOME_ASSISTANT_TOKEN=your_long_lived_token
SMART_HOME_COMMANDS_PATH=smart-home.commands.json
```

## Команды умного дома

Скопируйте пример:

```powershell
Copy-Item smart-home.commands.example.json smart-home.commands.json
```

Отредактируйте `entity_id` под свои сущности Home Assistant.

Пример команды:

```json
{
  "id": "movie_mode",
  "name": "режим кино",
  "aliases": ["включи режим кино", "кинорежим"],
  "service": "script.turn_on",
  "target": {
    "entity_id": "script.movie_mode"
  },
  "successText": "Включаю режим кино."
}
```

Проверить список команд:

```powershell
Invoke-RestMethod http://127.0.0.1:3030/api/home/commands
```

Запустить команду вручную:

```powershell
Invoke-RestMethod -Method Post http://127.0.0.1:3030/api/home/run/movie_mode
```

### Шаблонные команды с параметрами

`smart-home.commands.json` поддерживает не только фиксированные `aliases`, но и шаблоны `patterns`.

Пример:

```json
{
  "id": "search_youtube",
  "name": "поиск на ютубе",
  "patterns": [
    "найди на ютубе {query}",
    "найди в ютубе {query}"
  ],
  "service": "androidtv.adb_command",
  "target": {
    "entity_id": "media_player.android_tv"
  },
  "data": {
    "command": "am start -a android.intent.action.VIEW -d https://www.youtube.com/results?search_query={query|urlencode}"
  },
  "successText": "Ищу на YouTube: {query}."
}
```

Поддерживаемые подстановки:

- `{query}` - вставляет текст как есть;
- `{query|urlencode}` - вставляет URL-безопасную строку;
- `{query|lower}` - вставляет текст в нижнем регистре.

## Android TV / приставка

Рекомендуемый путь - подключить приставку к Home Assistant через Android TV / ADB integration, затем вызывать действия через whitelist.

Пример команды для главного экрана:

```json
{
  "id": "android_home",
  "name": "домой",
  "aliases": ["нажми домой", "главный экран"],
  "service": "androidtv.adb_command",
  "target": {
    "entity_id": "media_player.android_tv"
  },
  "data": {
    "command": "HOME"
  },
  "successText": "Открываю главный экран приставки."
}
```

### Подключение приставки к Home Assistant

1. Подключите ПК и приставку к одному роутеру.
2. Убедитесь, что на приставке доступен ADB по TCP/IP.
3. В Home Assistant откройте `Настройки -> Устройства и службы -> Добавить интеграцию`.
4. Найдите `Android Debug Bridge`.
5. Введите IP приставки, обычно в формате `192.168.x.x:5555`.
6. Подтвердите подключение на приставке, если система попросит.

### Где взять `entity_id`

В русской версии Home Assistant:

1. `Настройки -> Устройства и службы`.
2. Откройте устройство приставки.
3. Пролистайте до блока `Сущности`.
4. Откройте нужную сущность и скопируйте `Идентификатор сущности`.

Обычно нужны:

- `media_player.android_tv_...`
- `remote.android_tv_...`

### Готовые сценарии для приставки

После подстановки реального `media_player.*` в `smart-home.commands.json` можно использовать:

- `домой`
- `назад`
- `вверх`
- `вниз`
- `влево`
- `вправо`
- `ок`
- `открой ютуб`
- `плей пауза`
- `найди на ютубе interstellar trailer`
- `найди в яндекс музыке кино группа крови`
- `найди на кинопоиске интерстеллар`

Для экранов выбора профиля и прочих промежуточных меню это часто удобнее, чем пытаться автоматизировать UI-состояние приложения:

- `открой ютуб`
- `пульт вниз`
- `пульт ок`
- `найди на ютубе нужный ролик`

Короткие слова вроде `домой`, `ок`, `вниз` Алиса иногда трактует как системные или не отправляет в навык. Для более надежной работы лучше использовать формы с префиксом:

- `пульт вверх`
- `пульт вниз`
- `пульт влево`
- `пульт вправо`
- `пульт ок`
- `пульт назад`

## Windows-контроллер

Контроллер находится в `controller/`.

Сборка:

```powershell
dotnet publish .\controller\AliceSelfhostControl.csproj -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -o .\controller\publish
```

Запуск:

```powershell
.\controller\publish\AliceSelfhostControl.exe
```

Меню умеет:

- запускать Node, Cloudflare и WSL Home Assistant;
- останавливать процессы;
- переключать ответы через Станцию/ПК;
- менять inline timeout;
- переключать режим Cloudflare `quick/named`;
- показывать webhook URL;
- тестировать публичный webhook.

## Безопасность

В репозиторий не должны попадать:

- `.env`
- `smart-home.commands.json`
- `home-assistant/config`
- `*.log`
- API keys, webhook tokens, Home Assistant tokens
- локальные IP, если они раскрывают вашу сеть

Публичными являются только шаблоны:

- `.env.example`
- `smart-home.commands.example.json`
- `compose.home-assistant.yml`

## Быстрая диагностика

Проверить Node:

```powershell
Invoke-WebRequest http://127.0.0.1:3030/health -UseBasicParsing
```

Проверить Home Assistant:

```powershell
Invoke-WebRequest http://127.0.0.1:8123 -UseBasicParsing
```

Проверить контейнеры в WSL:

```powershell
wsl -d Ubuntu -- sh -lc "docker ps"
```

Проверить webhook:

```powershell
npm run test:webhook
```

## Дальнейший план

- Довести Home Assistant интеграции и реальные `entity_id`.
- Добавить Android TV сценарии.
- Подключить OpenClaw как агентный слой поверх whitelist-команд.
- Сделать более удобный UI/контроллер для конфигурации.
