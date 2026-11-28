// test/scenarios.test.js — сквозные сценарии, бюджеты, отзывы, очереди, детерминизм (П42, П45)
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTestSystem } = require('./fakes');
const { exampleQualifiedCandidate, exampleActiveDeal, exampleDeliveredTurn } = require('./examples');

test('полный сквозной путь: Radar → Deals → Envoy (доставка и обновление этапа сделки)', async () => {
  const { system, ctx, dealId, messengerSpy, clock } = await exampleDeliveredTurn();
  const inspected = await system.actions['Deals.inspect'].call({ id: dealId }, ctx);
  assert.equal(inspected.ok, true);
  assert.equal(inspected.receipt.deal.chatStage, 'agreed');
  assert.equal(messengerSpy.sent[0].handle, 'anna_fit');
  assert.equal(clock.pending(), 0);
});

test('Deals: пауза, возврат, запись артефактов и закрытие в успех', async () => {
  const { system, ctx, dealId, dealVersion } = await exampleActiveDeal();
  const fact = await system.actions['Deals.recordFact'].call({ id: dealId, version: dealVersion, factKey: 'budget', factValue: '300 USD' }, ctx);
  assert.equal(fact.ok, true);

  const paused = await system.actions['Deals.pause'].call({ id: dealId, version: fact.receipt.version, pauseKind: 'ours_price', pauseReason: 'дорого' }, ctx);
  assert.equal(paused.ok, true);
  assert.equal(paused.receipt.state, 'paused');

  const resumed = await system.actions['Deals.resume'].call({ id: dealId, version: paused.receipt.version }, ctx);
  assert.equal(resumed.ok, true);
  assert.equal(resumed.receipt.state, 'working');

  const closed = await system.actions['Deals.close'].call({ id: dealId, version: resumed.receipt.version, outcome: 'won', note: 'вышел рилс' }, ctx);
  assert.equal(closed.ok, true);
  assert.equal(closed.receipt.state, 'won');

  const card = await system.actions['Deals.inspect'].call({ id: dealId }, ctx);
  assert.equal(card.receipt.deal.facts.budget, '300 USD');
});

test('Radar: недоступный профиль и низкий скор дисквалифицируются штатно', async () => {
  const { system, clock, ctx } = buildTestSystem({
    profiles: {
      closed_acc: { unreachable: true, reason: '404' },
      tiny_acc: { followers: 500, er: 1.0, fakeScore: 0.1 },
    },
  });
  const r1 = await system.actions['Radar.submit'].call({ handle: 'closed_acc' }, ctx);
  const r2 = await system.actions['Radar.submit'].call({ handle: 'tiny_acc' }, ctx);
  await clock.runUntil(() => system.radar.outcomes.has(r1.receipt.id) && system.radar.outcomes.has(r2.receipt.id), 'оба завершены');

  assert.equal(system.radar.outcomes.get(r1.receipt.id).code, 'disqualified');
  assert.equal(system.radar.outcomes.get(r2.receipt.id).code, 'disqualified');
  assert.equal(clock.pending(), 0);
});

test('Radar: отзыв снимает ожидающего из очереди к пулу слотов (П22)', async () => {
  const { system, clock, ctx } = buildTestSystem();
  const r1 = await system.actions['Radar.submit'].call({ handle: 'first' }, ctx);
  const r2 = await system.actions['Radar.submit'].call({ handle: 'second' }, ctx);
  await new Promise(r => setImmediate(r));
  assert.equal(system.enrichPool.explain().waiting, 1);

  const wd = await system.actions['Radar.withdraw'].call({ id: r2.receipt.id }, ctx);
  assert.equal(wd.ok, true);
  await clock.runUntil(() => system.radar.outcomes.has(r1.receipt.id) && system.radar.outcomes.has(r2.receipt.id), 'оба завершены');

  assert.equal(system.radar.outcomes.get(r2.receipt.id).code, 'withdrawn');
  assert.equal(system.enrichPool.explain().waiting, 0);
  assert.equal(system.enrichPool.explain().free, 1);
  assert.equal(clock.pending(), 0);
});

test('Radar: исчерпание бюджета и авария соседа возвращают пул и не оставляют таймеров', async () => {
  const { system, clock, ctx } = buildTestSystem({
    declaration: { radar: { enrichSlots: 1, enrichMs: 5000, budgetMs: 2000 } },
  });
  const exp = await system.actions['Radar.submit'].call({ handle: 'slow_one' }, ctx);
  await clock.runUntil(() => system.radar.outcomes.has(exp.receipt.id), 'истёк бюджет');
  assert.equal(system.radar.outcomes.get(exp.receipt.id).code, 'expired');
  assert.equal(system.enrichPool.explain().free, 1);
  assert.equal(clock.pending(), 0);

  const crashEnv = buildTestSystem({ profiles: { broken: new Error('HikerAPI 503') } });
  const cr = await crashEnv.system.actions['Radar.submit'].call({ handle: 'broken' }, crashEnv.ctx);
  await crashEnv.clock.runUntil(() => crashEnv.system.radar.outcomes.has(cr.receipt.id), 'авария');
  assert.equal(crashEnv.system.radar.outcomes.get(cr.receipt.id).code, 'crashed');
  assert.equal(crashEnv.system.enrichPool.explain().free, 1);
  assert.equal(crashEnv.clock.pending(), 0);
});

test('Envoy: отклонение, таймаут менеджера, очередь при отказе канала и отзыв', async () => {
  // 1. Отклонение черновика
  let env = buildTestSystem();
  let r = await env.system.actions['Envoy.receive'].call({ handle: 'u1', text: 'привет' }, env.ctx);
  await env.clock.runUntil(() => env.system.desk.waitingIds().includes(r.receipt.id), 'ждёт');
  await env.system.actions['Envoy.reject'].call({ id: r.receipt.id, reason: 'не наш формат' }, env.ctx);
  await env.clock.runUntil(() => env.system.envoy.outcomes.has(r.receipt.id), 'отклонён');
  assert.equal(env.system.envoy.outcomes.get(r.receipt.id).code, 'rejected');
  assert.equal(env.clock.pending(), 0);

  // 2. Таймаут согласования
  env = buildTestSystem();
  r = await env.system.actions['Envoy.receive'].call({ handle: 'u2', text: 'сколько?' }, env.ctx);
  await env.clock.runUntil(() => env.system.envoy.outcomes.has(r.receipt.id), 'таймаут');
  assert.equal(env.system.envoy.outcomes.get(r.receipt.id).code, 'expired');
  assert.equal(env.clock.pending(), 0);

  // 3. Канал недоступен → очередь недоставленных
  env = buildTestSystem({ messenger: async () => ({ delivered: false, reason: 'окно 24ч закрыто' }) });
  r = await env.system.actions['Envoy.receive'].call({ handle: 'u3', text: 'ок' }, env.ctx);
  await env.clock.runUntil(() => env.system.desk.waitingIds().includes(r.receipt.id), 'ждёт');
  await env.system.actions['Envoy.approve'].call({ id: r.receipt.id, editedText: 'Уточнённый текст' }, env.ctx);
  await env.clock.runUntil(() => env.system.envoy.outcomes.has(r.receipt.id), 'в очереди');
  assert.equal(env.system.envoy.outcomes.get(r.receipt.id).code, 'queued');
  assert.equal(env.system.outboundQueue.explain().pending, 1);
  assert.equal(env.clock.pending(), 0);

  // 4. Отзыв во время ожидания
  env = buildTestSystem();
  r = await env.system.actions['Envoy.receive'].call({ handle: 'u4', text: 'алло' }, env.ctx);
  await env.clock.runUntil(() => env.system.desk.waitingIds().includes(r.receipt.id), 'ждёт');
  await env.system.actions['Envoy.withdraw'].call({ id: r.receipt.id }, env.ctx);
  await env.clock.runUntil(() => env.system.envoy.outcomes.has(r.receipt.id), 'снят');
  assert.equal(env.system.envoy.outcomes.get(r.receipt.id).code, 'withdrawn');
  assert.equal(env.clock.pending(), 0);
});

test('детерминизм: два прогона на подделках дают одинаковую историю вех', async () => {
  const run1 = await exampleDeliveredTurn();
  const run2 = await exampleDeliveredTurn();
  const norm = sys => sys.tree.getSnapshot().eventsHistory.map(e => ({
    action: e.action, nodeId: e.node.nodeId, nodeType: e.node.nodeType, status: e.node.status, timestamp: e.timestamp,
  }));
  assert.deepEqual(norm(run1.system), norm(run2.system));
});
