// test/stage2.test.js — замки Этапа 2: Скрытые/возврат, автоназначение менеджера, этапы Канбана и PersonaConfig в Envoy
const test = require('node:test');
const assert = require('node:assert/strict');
const { orderProblems } = require('../frame/arcs');
const { AUTOMATON: PERSONA_AUTOMATON } = require('../envoy/persona');
const { memoryStore } = require('../world/store-memory');
const { openAiCompatibleLlm } = require('../world/llm');
const { assemble, boot, serve, shutdown } = require('../assembly');
const { fakeClock, scriptedChance, fakeDiscoverySource, spyMessenger, OPERATOR } = require('./fakes');

test('Deals: hide/unhide, автоназначение менеджера из actor, метки времени и этапы Канбана', async () => {
  const clock = fakeClock();
  const store = memoryStore();
  const system = await serve(boot(assemble({
    clock,
    chance: scriptedChance(),
    store,
    discoverySource: fakeDiscoverySource(),
    llm: { async draftReply() { return { intent: 'reply', suggestedStage: 'negotiating', draftText: 'ok' }; } },
    messenger: spyMessenger(),
  }, { port: 0 })));
  const ctx = { actor: { name: 'Мария', rights: OPERATOR.rights } };

  try {
    const reg = await system.actions['Deals.register'].call({
      handle: 'stroy_blog',
      niche: '#строительство',
      estimatedCost: '45000 RUB',
      followers: 40000,
    }, ctx);
    assert.equal(reg.ok, true);
    const id = reg.receipt.id;

    // Скрыть → вернуть в Найдено
    const hid = await system.actions['Deals.hide'].call({ id, version: 1, note: 'подождём' }, ctx);
    assert.equal(hid.ok, true);
    assert.equal(hid.receipt.state, 'hidden');

    const unhid = await system.actions['Deals.unhide'].call({ id, version: 2 }, ctx);
    assert.equal(unhid.ok, true);
    assert.equal(unhid.receipt.state, 'found');

    // Взять в работу без явного поля manager → закрепляется за текущим actor ('Мария')
    const taken = await system.actions['Deals.take'].call({ id, version: 3 }, ctx);
    assert.equal(taken.ok, true);
    const card = (await system.actions['Deals.inspect'].call({ id }, ctx)).receipt.deal;
    assert.equal(card.manager, 'Мария');
    assert.equal(card.chatStage, 'offer_sent');
    assert.ok(card.takenAt);
    assert.ok(card.offerSentAt);

    // Проход по этапам Канбана: date_scheduled → published → followers_arrived → silent
    let v = card.version;
    for (const stage of ['date_scheduled', 'published', 'followers_arrived', 'silent']) {
      const adv = await system.actions['Deals.advance'].call({ id, version: v, chatStage: stage }, ctx);
      assert.equal(adv.ok, true);
      v = adv.receipt.version;
    }
    const finalCard = (await system.actions['Deals.inspect'].call({ id }, ctx)).receipt.deal;
    assert.equal(finalCard.chatStage, 'silent');
  } finally {
    await shutdown(system);
  }
});

test('Envoy PersonaConfig: orderProblems пуст, настройки сохраняются в store и попадают в системный промпт LLM', async () => {
  assert.deepEqual(orderProblems(PERSONA_AUTOMATON), []);
  const store = memoryStore();
  const captured = [];
  const fakeFetch = async (_url, opts) => {
    captured.push(JSON.parse(opts.body));
    return {
      ok: true,
      async json() {
        return { choices: [{ message: { content: JSON.stringify({ intent: 'reply', suggestedStage: 'negotiating', draftText: 'Привет!' }) } }] };
      },
    };
  };
  const makeWorld = clock => ({
    clock,
    chance: scriptedChance(),
    store,
    discoverySource: fakeDiscoverySource(),
    llm: openAiCompatibleLlm({ baseUrl: 'https://llm.local/v1', apiKey: 'k', model: 'm', fetchImpl: fakeFetch }),
    messenger: spyMessenger(),
  });

  const clock1 = fakeClock();
  const sys1 = await serve(boot(assemble(makeWorld(clock1), { port: 0, envoy: { batchMs: 500, approvalWaitMs: 5000, budgetMs: 15000 } })));
  const ctx = { actor: OPERATOR };
  try {
    const upd = await sys1.actions['Envoy.updatePersona'].call({
      context: 'Мы бренд строительных инструментов.',
      prohibitions: 'Никаких скидок на первый заказ.',
      instagramGreeting: 'Привет в IG, @{{handle}}!',
      telegramGreeting: 'Привет в TG, @{{handle}}!',
    }, ctx);
    assert.equal(upd.ok, true);
    assert.equal(upd.receipt.version, 2);

    const rec = await sys1.actions['Envoy.receive'].call({ handle: 'master_1', text: 'Сколько платите?' }, ctx);
    const turnId = rec.receipt.id;
    await clock1.runUntil(() => sys1.desk.waitingIds().includes(turnId), 'ждёт согласования');
    assert.equal(captured.length, 1);
    assert.match(captured[0].messages[0].content, /Мы бренд строительных инструментов/);
    assert.match(captured[0].messages[0].content, /Никаких скидок на первый заказ/);

    await sys1.actions['Envoy.reject'].call({ id: turnId, reason: 'тест' }, ctx);
    await clock1.runUntil(() => sys1.envoy.outcomes.has(turnId), 'закрыт');
  } finally {
    await shutdown(sys1);
  }

  // Рестарт: настройки персоны восстанавливаются из store
  const sys2 = await serve(boot(assemble(makeWorld(fakeClock()), { port: 0 })));
  try {
    assert.equal(sys2.envoy.persona.context, 'Мы бренд строительных инструментов.');
    assert.equal(sys2.envoy.persona.instagramGreeting, 'Привет в IG, @{{handle}}!');
    assert.equal(sys2.envoy.persona.telegramGreeting, 'Привет в TG, @{{handle}}!');
  } finally {
    await shutdown(sys2);
  }
});
