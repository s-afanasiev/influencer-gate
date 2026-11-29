// test/mirror.test.js — замки дерева вех, проекции UiMirroring, ревизий и остановки (П50, П20)
const test = require('node:test');
const assert = require('node:assert/strict');
const { accept } = require('../frame/ui-mirroring');
const { shutdown } = require('../assembly');
const { buildTestSystem } = require('./fakes');
const { exampleDeliveredTurn } = require('./examples');
const RADAR = require('../radar/vocabulary');
const DEALS = require('../deals/vocabulary');
const ENVOY = require('../envoy/vocabulary');
const TEAM = require('../team/vocabulary');

const KNOWN_TYPES = new Set([
  'App',
  ...Object.values(RADAR.NODE_TYPES),
  ...Object.values(DEALS.NODE_TYPES),
  ...Object.values(ENVOY.NODE_TYPES),
  ...Object.values(TEAM.NODE_TYPES),
]);

test('в истории вех нет класса unknown, нет неизвестных типов и нет незавершённых узлов работы', async () => {
  const { system } = await exampleDeliveredTurn();
  const snap = system.tree.getSnapshot();

  for (const ev of snap.eventsHistory) {
    assert.ok(KNOWN_TYPES.has(ev.node.nodeType), `неизвестный nodeType в истории: ${ev.node.nodeType}`);
    const cls = system.tree.classify(ev.node.status, ev.node.namespace);
    assert.notEqual(cls, 'unknown', `необъявленный статус «${ev.node.status}» у ${ev.node.nodeId}`);
  }

  for (const node of Object.values(snap.nodesById)) {
    if (node.kind === 'work') {
      assert.ok(system.tree.isTerminal(node.status, node.namespace), `незавершённый узел работы: ${node.nodeId} (${node.status})`);
    }
  }
});

test('повторный конец узла работы и вход после конца запрещены дверью дерева (П27)', async () => {
  const { system } = buildTestSystem();
  const w = system.tree.root({ nodeType: 'App', kind: 'work', title: 'work' });
  w.start();
  w.complete();
  assert.throws(() => w.complete(), /запрещён/);
  assert.throws(() => w.fail(new Error('late')), /запрещён/);
});

test('ревизии общей и модульных проекций непрерывны; accept различает пропуск, повтор и разрыв', async () => {
  const { system, clock, ctx } = buildTestSystem();
  const seen = { all: [], radar: [], deals: [], envoy: [] };
  system.mirroring.subscribe(m => seen.all.push(m));
  system.radarMirror.subscribe(m => seen.radar.push(m));
  system.dealsMirror.subscribe(m => seen.deals.push(m));
  system.envoyMirror.subscribe(m => seen.envoy.push(m));

  const sub = await system.actions['Radar.submit'].call({ handle: 'rev_check' }, ctx);
  await clock.runUntil(() => system.radar.outcomes.has(sub.receipt.id), 'готово');

  for (const [name, list] of Object.entries(seen)) {
    for (let i = 1; i < list.length; i++) {
      assert.equal(list[i].sync.prevRevision, list[i - 1].sync.revision, `разрыв ревизий в ${name}`);
    }
  }
  assert.ok(seen.radar.length > 0 && seen.deals.length > 0);

  assert.deepEqual(accept({ sync: { kind: 'live', revision: 1, prevRevision: 0 } }, undefined), { resync: 'missing_snapshot' });
  assert.deepEqual(accept({ sync: { kind: 'snapshot', revision: 5 } }, undefined), { apply: true, lastRevision: 5 });
  assert.deepEqual(accept({ sync: { kind: 'live', revision: 4, prevRevision: 3 } }, 5), { skip: 'already_in_snapshot' });
  assert.deepEqual(accept({ sync: { kind: 'live', revision: 7, prevRevision: 6 } }, 5), { resync: 'revision_gap' });
  assert.deepEqual(accept({ sync: { kind: 'live', revision: 6, prevRevision: 5 } }, 5), { apply: true, lastRevision: 6 });
});

test('shutdown закрывает приём первым, доводит процессы в полёте и закрывает сервер', async () => {
  const { system, clock, ctx } = buildTestSystem();
  await system.webServer.start();
  const sub = await system.actions['Radar.submit'].call({ handle: 'in_flight' }, ctx);
  assert.equal(sub.ok, true);

  const stopping = shutdown(system);
  const rejectedAfterClose = await system.actions['Radar.submit'].call({ handle: 'too_late' }, ctx);
  assert.equal(rejectedAfterClose.ok, false);
  assert.equal(rejectedAfterClose.code, 'denied');

  await clock.runUntil(() => system.radar.outcomes.has(sub.receipt.id), 'начатый доведён');
  await stopping;

  assert.equal(system.webServer.address(), null);
  assert.equal(system.app.snapshot().status, 'down');
  assert.equal(clock.pending(), 0);
});
