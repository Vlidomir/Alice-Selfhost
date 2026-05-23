# Cloudflare Tunnel для Alice Selfhost

Этот гайд описывает постоянный HTTPS endpoint для Яндекс Диалогов через Cloudflare named tunnel.

## Что получится

На выходе вы получите постоянный webhook вида:

```text
https://alice.example.ru/yandex-webhook?token=your_webhook_token
```

В отличие от quick tunnel, этот адрес не меняется после перезапуска.

## Что нужно заранее

- домен, который можно делегировать на Cloudflare;
- установленный `cloudflared`;
- работающий локальный webhook на `http://127.0.0.1:3030`;
- файл `.env` в корне проекта.

## Шаг 1. Добавьте домен в Cloudflare

1. Откройте Cloudflare Dashboard.
2. Нажмите `Add a site` или `Add a domain`.
3. Введите домен целиком, например `example.ru`.
4. Выберите `Free plan`.
5. На шаге DNS ничего критичного добавлять не нужно, если домен нужен только под tunnel.

## Шаг 2. Делегируйте nameserver'ы

Cloudflare покажет два nameserver'а вида:

```text
blakely.ns.cloudflare.com
charles.ns.cloudflare.com
```

В панели регистратора:

1. Откройте настройки DNS-серверов домена.
2. Удалите старые `ns1.*`, `ns2.*`.
3. Вставьте оба nameserver'а из Cloudflare.
4. Сохраните изменения.

После этого подождите активации зоны. Иногда это занимает несколько минут, иногда несколько часов.

## Шаг 3. Дождитесь статуса Active

В Cloudflare у домена должен появиться статус `Active`.

Пока статус не стал `Active`, создавать постоянный hostname для tunnel не имеет смысла.

## Шаг 4. Создайте tunnel

Путь в dashboard:

```text
Networking -> Tunnels
```

Дальше:

1. Нажмите `Create tunnel`.
2. Выберите `Cloudflared`.
3. Назовите tunnel, например `alice-selfhost`.
4. На шаге установки скопируйте `Tunnel token`.

Для этого проекта не нужен `API token` Cloudflare. Нужен именно `Tunnel token`.

## Шаг 5. Добавьте public hostname

Внутри tunnel:

1. Откройте вкладку `Routes`.
2. Нажмите `Add route`.
3. Выберите `Published application`.
4. Заполните поля:

```text
Subdomain: alice
Domain: example.ru
Service URL: http://127.0.0.1:3030
```

В результате hostname будет:

```text
alice.example.ru
```

## Шаг 6. Пропишите `.env`

Добавьте в `.env`:

```env
CLOUDFLARE_TUNNEL_MODE=named
CLOUDFLARE_TUNNEL_HOSTNAME=alice.example.ru
CLOUDFLARE_TUNNEL_TOKEN=your_cloudflare_tunnel_token
WEBHOOK_TOKEN=your_webhook_token
```

`CLOUDFLARE_TUNNEL_TOKEN` используется только для запуска tunnel.  
`WEBHOOK_TOKEN` используется только в URL Яндекс Диалогов.

## Шаг 7. Запустите проект

Если используете контроллер:

1. Выберите режим `named`.
2. Нажмите `Start all` или `Restart all`.

Если запускаете вручную:

```powershell
node src/server.js
```

## Шаг 8. Проверьте внешний health

Откройте:

```text
https://alice.example.ru/health
```

Если все поднялось, вы увидите JSON с `ok: true`.

## Шаг 9. Вставьте webhook в Яндекс Диалоги

В поле backend URL навыка нужно вставить полный адрес:

```text
https://alice.example.ru/yandex-webhook?token=your_webhook_token
```

В URL идет значение `WEBHOOK_TOKEN`, а не `CLOUDFLARE_TUNNEL_TOKEN`.

## Диагностика

### `quick tunnel` все еще крутится

Остановите старый процесс `cloudflared`, который был запущен как:

```text
cloudflared tunnel --url http://127.0.0.1:3030 --no-autoupdate
```

Иначе можно запутаться, какой именно URL сейчас активен.

### `service install` пишет, что service уже есть

Для этого проекта это не проблема. Контроллер умеет запускать named tunnel без `cloudflared service install`, через `tunnel run --token-file ...`.

### `Get your API token`

Эта кнопка не нужна для Alice Selfhost. Используйте `Tunnel token`.

### Домен активен, а hostname не отвечает

Проверьте:

- что локальный webhook жив на `127.0.0.1:3030`;
- что в tunnel route стоит именно `http://127.0.0.1:3030`;
- что в `.env` указан правильный `CLOUDFLARE_TUNNEL_HOSTNAME`.

### Нужен ли свой домен

Для постоянного hostname в Cloudflare named tunnel да, нужен.  
Без домена остается только временный `trycloudflare.com` quick tunnel.
