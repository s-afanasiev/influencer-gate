# Журнал затруднений по канонам ООП (CANON_FEEDBACK.md)

Проект: **Influencer Gate** (`C:\CODE\influencer_gate\`, Node.js 22+, CommonJS).
Источники правил: `oop-principles-v6.4.md`, `app-frame-canon.md`, `process-tree-ui-canon.md`.

---

## 1. Пробелы

1. **`loggerBridge` и `retentionBridge` упомянуты без реализации.** В `process-tree-ui-canon.md` (раздел 7) сборка вызывает `loggerBridge(tree, console)` и `retentionBridge(tree, { nodeType, keep })`, но в опорном коде дан только базовый `Bridge`. Реализовал оба в `frame/bridge.js` с защитой `try/catch` (по правилу раздела 14: «мост обязан ловить свои ошибки сам») и поддержкой `namespace`.
2. **Долгоживущая командно-управляемая сущность без фонового цикла.** В `app-frame-canon.md` (раздел 6) разобрана только процессная сущность (`HandleTicket` с циклом `while (!isClosed())`). В реальном продукте `Deal` (сделка) живёт днями и двигается командами людей (`Deals.take`, `Deals.pause`, `Deals.close`) без запущенного фонового промиса. Решение: корень `Deals` держит живые сущности и их узлы дерева, применяет дуги напрямую в дверях с проверкой `version` (П36), и обновляет `payload.doors` через `deal.can(input)`.
3. **Межтерриториальная передача (handoff) между `Radar` и `Deals` и между `Envoy` и `Deals`.** В `app-frame-canon.md` (раздел 9) явно отмечено, что вторая территория и её границы каркасом не покрыты. Решение: в точке сборки `assembly.js` в `Radar` и `Envoy` передаётся суженное полномочие (callback/capability), которое зовёт публичную дверь `Deals` (через `ActionSpec.call`), не ломая границу незнания между территориями (П28, П46).
4. **Аутентификация и VDS-запуск (`host`, `/healthz`).** В `app-frame-canon.md` (раздел 7) `WebServer` слушает строго `127.0.0.1` и подставляет единственного `actor` из декларации. Для Docker/VDS и открытой авторизации добавлены необязательные `host` (по умолчанию `127.0.0.1`), `resolveActor(req)` и `/healthz`.

## 2. Двусмысленности

1. **Двери с разными именами, но одним входом автомата (`Envoy.approve` и `Envoy.reject` → вход `decide`).** В `app-frame-canon.md` (раздел 6) `HUMAN_INPUTS` предполагает прямое соответствие «имя входа автомата = имя двери `Tickets.${input}`». Когда один вход автомата (`decide`) обслуживают две разные двери (`Envoy.approve`, `Envoy.reject`), формулу `HUMAN_INPUTS.map(...)` пришлось заменить на явную карту `DOORS_BY_INPUT` в корне территории.

## 3. Не смог применить

1. **П45 (сверка подделки БД с настоящей PostgreSQL):** в `test/store.test.js` добавлен единый контрактный замок для `world/store-memory.js` и `world/store-pg.js` (проходит на `memoryStore` и на `pgStore` поверх SQL-пула; для живой PostgreSQL включается через `TEST_DATABASE_URL`). В этом локальном прогоне живой PostgreSQL не поднимался, поэтому живой тест помечен `SKIP`.
2. **П46 (сужение полномочия на сущность для шагов):** как отмечено в `app-frame-canon.md` §9, шаг получает `candidate`/`turn` аргументом, а не read-only фасад. Соблюдается дисциплиной (все `apply()` зовёт только корневой процесс), но не закрыто физически.
3. **П26 (переживание перезапуска процессами в полёте):** активные сделки `Deals` восстанавливаются из `store` при старте (`Deals.restore()` в `serve()` сразу после `store.init()`, с защитой от коллизий ID и полным снимком `Deal.snapshot()` / `Deal.fromSnapshot()`). Восстановление активных `Radar`/`Envoy` процессов в полёте после рестарта пока отложено по П34.

## 4. Обращения к подробной версии (`oop-principles-full-v5.md`)

- **0 обращений** — формулировок `oop-principles-v6.4.md`, `app-frame-canon.md` и `process-tree-ui-canon.md` хватило для всех решений.

## 5. Опорный код

- **Скопировано без изменений (добавлены только `module.exports` / `require`):** `frame/process-tree.js`, `frame/ui-mirroring.js`, `frame/observed.js`, `frame/arcs.js`, `frame/action-spec.js`, `frame/signal.js`, `frame/waiting.js`, `world/real.js`, `public/mirror.js`. `[Проверено]`
- **Дополнено в `frame/bridge.js`:** добавлены `loggerBridge` и `retentionBridge` (в `process-tree-ui-canon.md` §7 есть сигнатуры, но нет тел). `[Проверено]`
- **Минимально расширено в `transport/web-server.js`:** добавлены необязательные `host = '127.0.0.1'`, `resolveActor = null` (для открытой авторизации по Bearer-токену на VDS) и `GET /healthz`. `[Проверено]`

## 6. Решения без опоры на документы

- Межтерриториальная связка через суженные полномочия в `assembly.js` (`handoffDeal` из `Radar` → `Deals.register`, `notifyDealStage` из `Envoy` → `Deals.advance`) с проверкой греп-замком отсутствия прямых импортов между территориями. `[Проверено]`
- Поддержка командно-управляемой долгоживущей сущности (`Deal`) рядом с процессными сущностями (`Candidate`, `DialogueTurn`). `[Проверено]`
- Тонкие адаптеры внешнего мира на встроенном `fetch` Node 20+: `world/llm.js` (OpenAI-compatible, с поддержкой `LLM_SYSTEM_PROMPT` и `LLM_SYSTEM_PROMPT_FILE`), `world/telegram.js`, `world/telegram-webhook.js`, `world/discovery-source.js`, плюс `world/store-pg.js` (PostgreSQL, пакет `pg`).
- Восстановление долгоживущих сущностей `Deals` вынесено в `async serve()` после `store.init()`, чтобы `boot()` оставался синхронным (по канону `app-frame-canon.md`).
- Контактная привязка `Deals.linkChat` оформлена отдельной дверью без смены жизненного состояния сделки (идемпотентное обновление метаданных `chatId` с записью снимка в `store`), а маршрутизация `telegramWebhook → Deals.findActive / Deals.linkChat / Deals.register → Envoy.receive` собрана целиком в `assembly.js` через публичные двери (П28). `[Проверено]`
- Расширение `MirrorKit` (`public/mirror.js`) для специализированных скинов (`radar-search`): добавлены `helpers.nodes()`, `helpers.renderDoor(doorName, node, { prefill, className })` и опциональный `skin.renderRoot(roots, helpers)` — это позволяет размещать операционные кнопки («Старт поиска», «Стоп», «Сохранить критерии») ровно в нужных визуальных блоках, оставаясь строго внутри `node.payload.doors` и `GET /api/doors`. `[Проверено]`

## 7. Оценка однозначности по слоям

| Слой | Продиктовано документами | На усмотрение | Комментарий |
|---|---|---|---|
| Каркас зеркала (`frame/process-tree`, `ui-mirroring`, `mirror.js`) | ~95 % | ~5 % | Опорный код лёг без правок; дописаны только тела `loggerBridge` и `retentionBridge` |
| Автомат и дуги (`frame/arcs`, `candidate`, `deal`, `dialogue-turn`) | ~90 % | ~10 % | Форма `ARCS`/`BIRTH`/`derive`/`orderProblems` полностью задана; выбор границ состояний — за доменом |
| Двери (`frame/action-spec`, паспорта территорий) | ~85 % | ~15 % | Не покрыт случай «две двери → один вход автомата» (`Envoy.approve`/`reject` → `decide`) |
| Шаги (`radar/steps`, `envoy/steps`, `deals/index`) | ~75 % | ~25 % | Процессные шаги однозначны, но командно-управляемая сущность (`Deal`) без цикла не имеет опорного примера |
| Транспорт и экран (`transport/web-server`, `public/`) | ~85 % | ~15 % | Потребовались `host`, `/healthz` и `resolveActor` для VDS и авторизации |
| Раскладка и запуск (`assembly.js`, `main.js`, `world/`) | ~70 % | ~30 % | Межтерриториальный handoff (3 территории) и подключение реальных адаптеров (PG/Telegram/LLM) оставлены на усмотрение |
| Замки (`test/`) | ~85 % | ~15 % | Список обязательных замков и проверка порчей чётко заданы; **24/24 зелёные, 6/6 порч пойманы** `[Проверено]` |

**Итоговая оценка однозначности:** ~83 %.

**Три самые крупные развилки:**
1. **Процессная vs командно-управляемая сущность:** как оформить долгоживущую `Deal` (живущую днями по командам менеджера) в одном каркасе с `Candidate` и `DialogueTurn` (имеющими фоновый цикл `while (!isClosed())`).
2. **Связь между тремя автономными территориями (`Radar → Deals ← Envoy`):** как передать факт из одной территории в другую без нарушения П28/П30 (решено через суженные callback-полномочия на двери в `assembly.js`).
3. **Несколько дверей на один вход автомата:** `Envoy.approve` и `Envoy.reject` оба обслуживают вход `decide` в состоянии `awaiting_manager`, что сломало шаблон `HUMAN_INPUTS.map(i => 'Territory.' + i)`.

