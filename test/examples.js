// test/examples.js — замки-примеры, возвращающие живые проверенные экземпляры (П47)
const assert = require('node:assert/strict');
const { buildTestSystem } = require('./fakes');

async function exampleQualifiedCandidate() {
  const env = buildTestSystem({
    profiles: { anna_fit: { followers: 42000, er: 5.2, fakeScore: 0.08 } },
  });
  const { system, clock, ctx } = env;
  const sub = await system.actions['Radar.submit'].call({ handle: '@anna_fit', niche: 'fitness', source: 'search' }, ctx);
  assert.equal(sub.ok, true);
  assert.equal(sub.receipt.kind, 'Submitted');
  const candidateId = sub.receipt.id;

  await clock.runUntil(() => system.radar.outcomes.has(candidateId), 'кандидат завершён');
  const out = await system.actions['Radar.outcome'].call({ id: candidateId }, ctx);
  assert.equal(out.ok, true);
  assert.equal(out.receipt.code, 'handed_off');
  assert.ok(out.receipt.dealId, 'кандидат передан в Deals');
  return { ...env, candidateId, dealId: out.receipt.dealId };
}

async function exampleActiveDeal() {
  const env = await exampleQualifiedCandidate();
  const { system, ctx, dealId } = env;
  const taken = await system.actions['Deals.take'].call({ id: dealId, version: 1, manager: 'irina' }, ctx);
  assert.equal(taken.ok, true);
  assert.equal(taken.receipt.kind, 'Taken');
  assert.equal(taken.receipt.state, 'working');
  return { ...env, dealVersion: taken.receipt.version };
}

async function exampleDeliveredTurn() {
  const env = await exampleActiveDeal();
  const { system, clock, ctx, dealId, messengerSpy } = env;
  const rec = await system.actions['Envoy.receive'].call({ handle: 'anna_fit', text: 'Интересно, сколько платите?', dealId }, ctx);
  assert.equal(rec.ok, true);
  const turnId = rec.receipt.id;

  await clock.runUntil(() => system.desk.waitingIds().includes(turnId), 'ждёт решения менеджера');
  const appr = await system.actions['Envoy.approve'].call({ id: turnId }, ctx);
  assert.equal(appr.ok, true);

  await clock.runUntil(() => system.envoy.outcomes.has(turnId), 'такт доставлен');
  const out = await system.actions['Envoy.outcome'].call({ id: turnId }, ctx);
  assert.equal(out.ok, true);
  assert.equal(out.receipt.code, 'delivered');
  assert.equal(messengerSpy.sent.length, 1);
  return { ...env, turnId };
}

module.exports = { exampleQualifiedCandidate, exampleActiveDeal, exampleDeliveredTurn };
