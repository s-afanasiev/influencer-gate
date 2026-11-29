// test/store.test.js — контрактный замок хранилищ (store-memory / store-pg, П45) и восстановление активных сделок при старте
const test = require('node:test');
const assert = require('node:assert/strict');
const { memoryStore } = require('../world/store-memory');
const { pgStore } = require('../world/store-pg');
const { assemble, boot, serve, shutdown } = require('../assembly');
const { fakeClock, scriptedChance, fakeDiscoverySource, fakeLlm, spyMessenger, OPERATOR } = require('./fakes');

function fakePgPool() {
  const rows = new Map();
  const settings = new Map();
  const users = new Map();
  let initialized = false;
  let ended = false;
  return {
    get initialized() { return initialized; },
    get ended() { return ended; },
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      if (/^CREATE TABLE IF NOT EXISTS deals/i.test(normalized)) {
        initialized = true;
        return { rows: [] };
      }
      if (/^INSERT INTO deals/i.test(normalized)) {
        const [id, , , , snapshotJson] = params;
        rows.set(id, { snapshot: JSON.parse(snapshotJson), updatedAt: Date.now() });
        return { rows: [] };
      }
      if (/^SELECT snapshot FROM deals WHERE id = \$1/i.test(normalized)) {
        const found = rows.get(params[0]);
        return { rows: found ? [{ snapshot: JSON.parse(JSON.stringify(found.snapshot)) }] : [] };
      }
      if (/^SELECT snapshot FROM deals ORDER BY updated_at DESC/i.test(normalized)) {
        const list = [...rows.values()]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map(r => ({ snapshot: JSON.parse(JSON.stringify(r.snapshot)) }));
        return { rows: list };
      }
      if (/^INSERT INTO settings/i.test(normalized)) {
        const [key, valueJson] = params;
        settings.set(key, JSON.parse(valueJson));
        return { rows: [] };
      }
      if (/^SELECT value FROM settings WHERE key = \$1/i.test(normalized)) {
        const found = settings.get(params[0]);
        return { rows: found !== undefined ? [{ value: JSON.parse(JSON.stringify(found)) }] : [] };
      }
      if (/^INSERT INTO users/i.test(normalized)) {
        const [id, , snapshotJson] = params;
        users.set(id, JSON.parse(snapshotJson));
        return { rows: [] };
      }
      if (/^SELECT snapshot FROM users ORDER BY id ASC/i.test(normalized)) {
        return { rows: [...users.values()].map(u => ({ snapshot: JSON.parse(JSON.stringify(u)) })) };
      }
      throw new Error(`Неожиданный SQL в fakePgPool: ${normalized}`);
    },
    async end() { ended = true; },
  };
}

async function assertStoreContract(store) {
  await store.init();

  const missing = await store.getDeal('D-missing');
  assert.equal(missing, null);

  const d1 = {
    id: 'D-1',
    handle: 'alpha',
    chatId: '1001',
    source: 'radar',
    followers: 25000,
    er: 4.5,
    score: 80,
    manager: null,
    integrationSeq: 0,
    chatStage: null,
    facts: {},
    pauseKind: null,
    pauseSide: null,
    pauseReason: null,
    closeNote: null,
    version: 1,
    state: 'found',
  };
  await store.saveDeal(d1);

  // Мутация исходного объекта не должна портить сохранённый снимок
  d1.facts.budget = 'MUTATED';
  const loaded1 = await store.getDeal('D-1');
  assert.equal(loaded1.id, 'D-1');
  assert.equal(loaded1.handle, 'alpha');
  assert.deepEqual(loaded1.facts, {});

  // Повторная запись обновляет снимок (upsert)
  const d1Updated = { ...loaded1, state: 'working', manager: 'Ольга', version: 2, facts: { budget: '50000' } };
  await store.saveDeal(d1Updated);
  const reloaded1 = await store.getDeal('D-1');
  assert.equal(reloaded1.state, 'working');
  assert.equal(reloaded1.version, 2);
  assert.deepEqual(reloaded1.facts, { budget: '50000' });

  const d2 = { ...d1, id: 'D-2', handle: 'beta', state: 'won', version: 3, facts: {} };
  await store.saveDeal(d2);

  const all = await store.listDeals();
  const ids = all.map(r => r.id).sort();
  assert.deepEqual(ids, ['D-1', 'D-2']);

  assert.equal(await store.getSetting('radar.search'), null);
  await store.saveSetting('radar.search', { hashtags: ['#a'], intervalMinutes: 30 });
  assert.deepEqual(await store.getSetting('radar.search'), { hashtags: ['#a'], intervalMinutes: 30 });

  await store.saveUser({ id: 'U-1', email: 'a@b.c', name: 'A', role: 'admin', telegramId: '123', passwordHash: 'h', version: 1, state: 'active' });
  const userList = await store.listUsers();
  assert.equal(userList.length, 1);
  assert.equal(userList[0].email, 'a@b.c');

  await store.close();
}

test('контрактный замок хранилища: store-memory проходит полный контракт (П45)', async () => {
  await assertStoreContract(memoryStore());
});

test('контрактный замок хранилища: store-pg проходит контракт поверх SQL-пула (П45)', async () => {
  const pool = fakePgPool();
  await assertStoreContract(pgStore({ connectionString: 'postgres://local/test', pool }));
  assert.equal(pool.initialized, true);
  assert.equal(pool.ended, true);
});

test('контрактный замок хранилища: store-pg на живой PostgreSQL (TEST_DATABASE_URL)', {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  const store = pgStore({ connectionString: process.env.TEST_DATABASE_URL });
  await assertStoreContract(store);
});

test('Deals: восстановление активных сделок из store при старте (serve) без коллизии ID', async () => {
  const store = memoryStore();
  const makeWorld = () => ({
    clock: fakeClock(),
    chance: scriptedChance(),
    store,
    discoverySource: fakeDiscoverySource(),
    llm: fakeLlm(),
    messenger: spyMessenger(),
  });

  // Запуск 1: создаём 3 сделки — активную на паузе (D-1), закрытую в успех (D-2) и новую found (D-3)
  const sys1 = await serve(boot(assemble(makeWorld(), { port: 0 })));
  const ctx = { actor: OPERATOR };
  try {
    const r1 = await sys1.actions['Deals.register'].call({ handle: 'creator_one', source: 'radar', score: 82 }, ctx);
    assert.equal(r1.receipt.id, 'D-1');
    await sys1.actions['Deals.take'].call({ id: 'D-1', version: 1, manager: 'Ольга' }, ctx);
    await sys1.actions['Deals.recordFact'].call({ id: 'D-1', version: 2, factKey: 'budget', factValue: '50000 RUB' }, ctx);
    await sys1.actions['Deals.pause'].call({ id: 'D-1', version: 3, pauseKind: 'theirs_busy', pauseReason: 'на съёмках' }, ctx);

    const r2 = await sys1.actions['Deals.register'].call({ handle: 'creator_won', source: 'manual' }, ctx);
    assert.equal(r2.receipt.id, 'D-2');
    await sys1.actions['Deals.take'].call({ id: 'D-2', version: 1, manager: 'Иван' }, ctx);
    await sys1.actions['Deals.close'].call({ id: 'D-2', version: 2, outcome: 'won', note: 'опубликовано' }, ctx);

    const r3 = await sys1.actions['Deals.register'].call({ handle: 'creator_found', source: 'inbound' }, ctx);
    assert.equal(r3.receipt.id, 'D-3');
  } finally {
    await shutdown(sys1);
  }

  // Запуск 2: поднимаем процесс с тем же store — активные D-1 и D-3 восстанавливаются, D-2 пропускается
  const sys2 = await serve(boot(assemble(makeWorld(), { port: 0 })));
  try {
    const i1 = await sys2.actions['Deals.inspect'].call({ id: 'D-1' }, ctx);
    assert.equal(i1.receipt.kind, 'Deal');
    assert.equal(i1.receipt.deal.state, 'paused');
    assert.equal(i1.receipt.deal.version, 4);
    assert.equal(i1.receipt.deal.manager, 'Ольга');
    assert.deepEqual(i1.receipt.deal.facts, { budget: '50000 RUB' });

    const i2 = await sys2.actions['Deals.inspect'].call({ id: 'D-2' }, ctx);
    assert.equal(i2.receipt.kind, 'NotFound');

    const i3 = await sys2.actions['Deals.inspect'].call({ id: 'D-3' }, ctx);
    assert.equal(i3.receipt.kind, 'Deal');
    assert.equal(i3.receipt.deal.state, 'found');

    // Восстановленная сделка D-1 продолжает жить и реагирует на команды с сохранением version
    const resumed = await sys2.actions['Deals.resume'].call({ id: 'D-1', version: 4 }, ctx);
    assert.equal(resumed.ok, true);
    assert.equal(resumed.receipt.state, 'working');
    assert.equal(resumed.receipt.version, 5);

    // Новая сделка получает D-4, а не D-1 (нет коллизии с закрытой D-2 и активными D-1/D-3)
    const r4 = await sys2.actions['Deals.register'].call({ handle: 'creator_new', source: 'manual' }, ctx);
    assert.equal(r4.ok, true);
    assert.equal(r4.receipt.id, 'D-4');

    // Узлы восстановленных сделок видны в зеркале Deals с правильными дверьми
    const dealsSnap = sys2.dealsMirror.getSnapshot();
    const d3Node = Object.values(dealsSnap.nodesById).find(n => n.payload?.id === 'D-3');
    assert.ok(d3Node, 'D-3 должен быть в зеркале Deals');
    assert.deepEqual(d3Node.payload.doors, ['Deals.take', 'Deals.hide', 'Deals.close']);
  } finally {
    await shutdown(sys2);
  }
});
