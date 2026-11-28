# Influencer Gate

Open-source система поиска инфлюенсеров (**Radar**), ведения воронки сделок (**Deals**) и ИИ-ассистируемых переговоров в мессенджере (**Envoy**).

Построена на **Node.js 20+** (CommonJS) с выводимой витриной процессов (`ProcessTree` + `UiMirroring` + паспорта дверей `ActionSpec`) и выкладкой на обычный VDS (systemd или Docker Compose) — без привязки к Google Cloud, Google Sheets и Google OAuth.

## Архитектура (три автономные территории)

- **`radar/`** — приём кандидатов, ограниченный пул обогащения профилей (`ResourcePool`), скоринг и автоматическая передача подходящих в `Deals`.
- **`deals/`** — единая точка правды по жизненному циклу сделки (`found → working ↔ paused → won / rejected / archived`), оптимистическая блокировка по `version`, привязка `chatId`, фиксация артефактов интеграции и восстановление активных сделок из `store` при старте.
- **`envoy/`** — накопитель входящих сообщений, генерация черновика через OpenAI-compatible LLM (с настраиваемым системным промптом), согласование с менеджером (`AnswerDesk`), доставка в Telegram и очередь недоставленных.
- **`frame/`** — доменно-нейтральный каркас (`ProcessTree`, `UiMirroring`, `ActionSpec`, `arcs`, `signal`, `waiting`).
- **`world/`** — тонкие адаптеры внешнего мира (`store-memory`, `store-pg`, `telegram`, `telegram-webhook`, `llm`, `discovery-source`, `auth`).
- **`public/`** — выводимая витрина с 3 независимыми панелями (`mirror-radar`, `mirror-deals`, `mirror-envoy`) и формами, построенными автоматически из `GET /api/doors`.

## Быстрый старт локально

```bash
npm install
node --test test/*.test.js   # прогон всех замков (без БД и внешних ключей)
node main.js                 # запуск на http://127.0.0.1:4500
```

Для проверки контрактного замка `store-pg` на живой PostgreSQL:

```bash
TEST_DATABASE_URL=postgres://gate:pass@127.0.0.1:5432/influencer_gate node --test test/store.test.js
```

## Выкладка на слабый VDS без Docker (1 vCPU / 1 GB RAM, systemd)

Оптимальный вариант для минимального VDS (Ubuntu/Debian) без накладных расходов Docker:

1. Установите **Node.js 20+**, **PostgreSQL** и **Caddy** (или Nginx) как обратный прокси с HTTPS.
2. Создайте системного пользователя и разверните проект в `/opt/influencer-gate`:
   ```bash
   sudo useradd -r -s /usr/sbin/nologin influencer-gate
   sudo mkdir -p /opt/influencer-gate && sudo chown influencer-gate:influencer-gate /opt/influencer-gate
   # скопируйте репозиторий в /opt/influencer-gate, затем:
   cd /opt/influencer-gate
   npm ci --omit=dev
   cp deploy/.env.example deploy/.env
   # заполните DATABASE_URL, OPERATOR_TOKEN, TELEGRAM_* и LLM_* (можно задать LLM_SYSTEM_PROMPT или LLM_SYSTEM_PROMPT_FILE)
   ```
3. Установите и запустите systemd-юнит (ограничение кучи Node `--max-old-space-size=384` и graceful shutdown 30s):
   ```bash
   sudo cp deploy/influencer-gate.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now influencer-gate
   sudo journalctl -u influencer-gate -f
   ```
4. Проксируйте внешний домен на `127.0.0.1:4500` (пример в `deploy/Caddyfile`) и проверьте `GET /healthz`.

## Выкладка через Docker Compose (+ PostgreSQL + Caddy)

```bash
cd deploy
cp .env.example .env
# заполните APP_DOMAIN, POSTGRES_PASSWORD и ключи интеграций
docker compose up -d --build
```

## Лицензия

[GNU AGPLv3](LICENSE)
