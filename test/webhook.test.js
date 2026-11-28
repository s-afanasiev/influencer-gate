// test/webhook.test.js — замки приёма Telegram-вебхука, связки Telegram ↔ Deals (chatId) и системного промпта LLM
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTelegramWebhook } = require('../world/telegram-webhook');
const { openAiCompatibleLlm, DEFAULT_SYSTEM_PROMPT } = require('../world/llm');
const { memoryStore } = require('../world/store-memory');
const { assemble, boot, serve, shutdown } = require('../assembly');
const { fakeClock, scriptedChance, fakeDiscoverySource, fakeLlm, spyMessenger, OPERATOR } = require('./fakes');

async function startWithWebhook(secret = 'sec-123') {
  const clock = fakeClock();
  const store = memoryStore();
  const messenger = spyMessenger();
  const world = {
    clock,
    chance: scriptedChance(),
    store,
    discoverySource: fakeDiscoverySource(),
    llm: fakeLlm(),
    messenger,
    telegramWebhook: createTelegramWebhook({ secret }),
  };
  const system = await serve(boot(assemble(world, { port: 0, envoy: { batchMs: 1000, approvalWaitMs: 5000, budgetMs: 15000 } })));
  return { system, clock, store, messenger, base: system.webServer.address() };
}

test('Telegram webhook: проверяет секрет, дедуплицирует update_id, игнорирует ботов, создаёт inbound-сделку и передаёт chatId в доставку', async () => {
  const { system, clock, store, messenger, base } = await startWithWebhook('my-secret');
  const postHook = (body, secret = 'my-secret') => fetch(`${base}/webhook/telegram`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) },
    body: JSON.stringify(body),
  }).then(async r => ({ status: r.status, body: await r.json() }));

  try {
    // 1. Неверный секрет → 403
    const badSec = await postHook({ update_id: 1, message: { from: { username: 'b' }, text: 'hi' } }, 'wrong');
    assert.equal(badSec.status, 403);
    assert.equal(badSec.body.code, 'forbidden');

    // 2. Сообщение от бота игнорируется
    const fromBot = await postHook({ update_id: 2, message: { from: { username: 'some_bot', is_bot: true }, text: 'hi' } });
    assert.equal(fromBot.status, 200);
    assert.equal(fromBot.body.ignored, 'bot_sender');

    // 3. Живое business_message → автоматически регистрирует inbound-сделку с chatId и создаёт такт в Envoy
    const live = await postHook({
      update_id: 100,
      business_message: { from: { id: 555, username: 'creator_tg' }, chat: { id: 555 }, text: 'Сколько стоит интеграция?' },
    });
    assert.equal(live.status, 200);
    assert.equal(live.body.ok, true);
    assert.equal(live.body.receipt.kind, 'Received');
    const turnId = live.body.receipt.id;

    // Сделка создана в Deals с source='inbound' и chatId='555'
    const found = await system.actions['Deals.findActive'].call({ chatId: '555' }, { actor: OPERATOR });
    assert.equal(found.receipt.kind, 'Deal');
    assert.equal(found.receipt.deal.handle, 'creator_tg');
    assert.equal(found.receipt.deal.source, 'inbound');
    assert.equal(found.receipt.deal.chatId, '555');

    const stored = await store.getDeal(found.receipt.deal.id);
    assert.equal(stored.chatId, '555');

    // 4. Повтор того же update_id → дедупликация
    const dup = await postHook({
      update_id: 100,
      business_message: { from: { id: 555, username: 'creator_tg' }, chat: { id: 555 }, text: 'Сколько стоит интеграция?' },
    });
    assert.equal(dup.status, 200);
    assert.equal(dup.body.ignored, 'duplicate_update');

    // Доводим такт до доставки и проверяем, что messenger получил chatId='555'
    await clock.runUntil(() => system.desk.waitingIds().includes(turnId), 'ждёт решения');
    await system.actions['Envoy.approve'].call({ id: turnId }, { actor: OPERATOR });
    await clock.runUntil(() => system.envoy.outcomes.has(turnId), 'доставлен');
    assert.equal(system.envoy.outcomes.get(turnId).code, 'delivered');
    assert.equal(messenger.sent.length, 1);
    assert.equal(messenger.sent[0].chatId, '555');
  } finally {
    await shutdown(system);
  }
});

test('Telegram ↔ Deals: привязывает chatId к существующей сделке по handle и находит её по chatId при смене ника', async () => {
  const { system, clock, store, base } = await startWithWebhook('sec-2');
  const postHook = body => fetch(`${base}/webhook/telegram`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'sec-2' },
    body: JSON.stringify(body),
  }).then(async r => ({ status: r.status, body: await r.json() }));

  try {
    // Сделка уже создана заранее (например, из Radar), chatId ещё не известен
    const reg = await system.actions['Deals.register'].call({ handle: 'blogger_pro', source: 'radar', score: 88 }, { actor: OPERATOR });
    assert.equal(reg.ok, true);
    const dealId = reg.receipt.id;
    await system.actions['Deals.take'].call({ id: dealId, version: 1, manager: 'Ольга' }, { actor: OPERATOR });

    // Входящее сообщение по handle='blogger_pro' с chat.id=777001
    const hook1 = await postHook({
      update_id: 201,
      message: { from: { id: 777001, username: 'blogger_pro' }, chat: { id: 777001 }, text: 'Давай обсудим условия' },
    });
    assert.equal(hook1.status, 200);
    const turn1 = hook1.body.receipt.id;

    // Сделка не дублируется, а получает chatId='777001' в карточке и в store
    assert.equal(system.deals.deals.size, 1);
    const inspected = await system.actions['Deals.inspect'].call({ id: dealId }, { actor: OPERATOR });
    assert.equal(inspected.receipt.deal.chatId, '777001');
    assert.equal((await store.getDeal(dealId)).chatId, '777001');

    // Доводим первый такт до доставки — этап сделки обновляется до agreed
    await clock.runUntil(() => system.desk.waitingIds().includes(turn1), 'ждёт решения #1');
    await system.actions['Envoy.approve'].call({ id: turn1 }, { actor: OPERATOR });
    await clock.runUntil(() => system.envoy.outcomes.has(turn1), 'доставлен #1');
    const afterDelivery = await system.actions['Deals.inspect'].call({ id: dealId }, { actor: OPERATOR });
    assert.equal(afterDelivery.receipt.deal.chatStage, 'agreed');

    // Контакт сменил username в Telegram, но chat.id тот же (777001) — дубликат сделки не создаётся
    const hook2 = await postHook({
      update_id: 202,
      message: { from: { id: 777001, username: 'blogger_renamed' }, chat: { id: 777001 }, text: 'Ок, жду бриф' },
    });
    assert.equal(hook2.status, 200);
    assert.equal(system.deals.deals.size, 1);
    const turn2 = hook2.body.receipt.id;
    await clock.runUntil(() => system.desk.waitingIds().includes(turn2), 'ждёт решения #2');
    await system.actions['Envoy.approve'].call({ id: turn2 }, { actor: OPERATOR });
    await clock.runUntil(() => system.envoy.outcomes.has(turn2), 'доставлен #2');
  } finally {
    await shutdown(system);
  }
});

test('world/llm: поддерживает системный промпт из строки и из файла (LLM_SYSTEM_PROMPT / LLM_SYSTEM_PROMPT_FILE)', async () => {
  const captured = [];
  const fakeFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    captured.push(body);
    return {
      ok: true,
      async json() {
        return {
          choices: [{ message: { content: JSON.stringify({ intent: 'reply', suggestedStage: 'negotiating', draftText: 'Ок!' }) } }],
        };
      },
    };
  };

  // 1. По умолчанию
  const llmDefault = openAiCompatibleLlm({ baseUrl: 'https://llm.local/v1', apiKey: 'k', model: 'm', fetchImpl: fakeFetch });
  assert.equal(llmDefault.systemPrompt, DEFAULT_SYSTEM_PROMPT);
  await llmDefault.draftReply({ handle: 'a', dealId: 'D-1', messages: ['привет'] });
  assert.equal(captured[0].messages[0].content, DEFAULT_SYSTEM_PROMPT);

  // 2. Из строки
  const llmInline = openAiCompatibleLlm({
    baseUrl: 'https://llm.local/v1',
    apiKey: 'k',
    model: 'm',
    systemPrompt: 'Ты строгий менеджер бренда X. Отвечай JSON.',
    fetchImpl: fakeFetch,
  });
  await llmInline.draftReply({ handle: 'a', dealId: 'D-1', messages: ['привет'] });
  assert.equal(captured[1].messages[0].content, 'Ты строгий менеджер бренда X. Отвечай JSON.');

  // 3. Из файла
  const tmpFile = path.join(os.tmpdir(), `influencer-gate-prompt-${Date.now()}.txt`);
  fs.writeFileSync(tmpFile, 'Промпт из файла на VDS.\nВсегда отвечай вежливо.\n', 'utf8');
  try {
    const llmFile = openAiCompatibleLlm({
      baseUrl: 'https://llm.local/v1',
      apiKey: 'k',
      model: 'm',
      systemPromptFile: tmpFile,
      fetchImpl: fakeFetch,
    });
    await llmFile.draftReply({ handle: 'a', dealId: 'D-1', messages: ['привет'] });
    assert.equal(captured[2].messages[0].content, 'Промпт из файла на VDS.\nВсегда отвечай вежливо.');
  } finally {
    fs.unlinkSync(tmpFile);
  }
});
