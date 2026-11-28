// test/doors.test.js — замки паспортов дверей и единого конверта (П48, П24, П38)
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTestSystem } = require('./fakes');

test('сырой ввод, лишнее поле, неверный oneOf и отсутствие права дают свои коды конверта', async () => {
  const { system, ctx } = buildTestSystem();

  const missing = await system.actions['Radar.submit'].call({}, ctx);
  assert.deepEqual({ ok: missing.ok, code: missing.code }, { ok: false, code: 'bad_input' });

  const extra = await system.actions['Radar.submit'].call({ handle: 'ok', unknownField: 1 }, ctx);
  assert.deepEqual({ ok: extra.ok, code: extra.code }, { ok: false, code: 'bad_input' });

  const badEnum = await system.actions['Deals.register'].call({ handle: 'ok', source: 'tiktok' }, ctx);
  assert.deepEqual({ ok: badEnum.ok, code: badEnum.code }, { ok: false, code: 'bad_input' });

  const forbidden = await system.actions['Deals.register'].call({ handle: 'ok' }, { actor: { name: 'guest', rights: [] } });
  assert.deepEqual({ ok: forbidden.ok, code: forbidden.code }, { ok: false, code: 'forbidden' });
});

test('дверь-вопрос различает Pending, Outcome и NotFound (П38)', async () => {
  const { system, clock, ctx } = buildTestSystem();

  const nf = await system.actions['Radar.outcome'].call({ id: 'R-99' }, ctx);
  assert.equal(nf.ok, true);
  assert.equal(nf.receipt.kind, 'NotFound');

  const sub = await system.actions['Radar.submit'].call({ handle: 'blog_one' }, ctx);
  const pending = await system.actions['Radar.outcome'].call({ id: sub.receipt.id }, ctx);
  assert.equal(pending.ok, true);
  assert.equal(pending.receipt.kind, 'Pending');

  await clock.runUntil(() => system.radar.outcomes.has(sub.receipt.id), 'готово');
  const done = await system.actions['Radar.outcome'].call({ id: sub.receipt.id }, ctx);
  assert.equal(done.ok, true);
  assert.equal(done.receipt.kind, 'Outcome');
  assert.equal(done.receipt.code, 'handed_off');
  assert.equal(clock.pending(), 0);
});

test('Deals: защита версий (П36) и запрет закрыть в успех без взятия в работу', async () => {
  const { system, ctx } = buildTestSystem();
  const reg = await system.actions['Deals.register'].call({ handle: 'kate_vlog', source: 'manual' }, ctx);
  assert.equal(reg.ok, true);
  const id = reg.receipt.id;

  const wonEarly = await system.actions['Deals.close'].call({ id, version: 1, outcome: 'won' }, ctx);
  assert.equal(wonEarly.ok, false);
  assert.equal(wonEarly.code, 'denied');

  const stageEarly = await system.actions['Deals.advance'].call({ id, version: 1, chatStage: 'agreed' }, ctx);
  assert.equal(stageEarly.ok, false);
  assert.equal(stageEarly.code, 'denied');

  const taken = await system.actions['Deals.take'].call({ id, version: 1, manager: 'irina' }, ctx);
  assert.equal(taken.ok, true);

  const stale = await system.actions['Deals.pause'].call({ id, version: 1, pauseKind: 'ours_price' }, ctx);
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'denied');
});
