// test/team-auth.test.js — замки Этапа 3: email-авторизация, роли админов, привязка Telegram ID и пересылка черновиков Envoy менеджеру
const test = require('node:test');
const assert = require('node:assert/strict');
const { orderProblems } = require('../frame/arcs');
const { AUTOMATON: MEMBER_AUTOMATON } = require('../team/member');
const { createAuthService } = require('../world/auth');
const { memoryStore } = require('../world/store-memory');
const { assemble, boot, serve, shutdown } = require('../assembly');
const { fakeClock, scriptedChance, fakeDiscoverySource, fakeLlm, spyMessenger } = require('./fakes');

test('TeamMember: orderProblems пуст', () => {
  assert.deepEqual(orderProblems(MEMBER_AUTOMATON), []);
});

test('Team + Auth + Envoy: регистрация по email, роли, привязка Telegram ID, пересылка черновика менеджеру и рестарт', async () => {
  const store = memoryStore();
  const clock1 = fakeClock();
  const messenger = spyMessenger();
  const makeSystem = (clock, msg) => serve(boot(assemble({
    clock,
    chance: scriptedChance(),
    store,
    discoverySource: fakeDiscoverySource(),
    llm: fakeLlm(),
    messenger: msg,
    createAuth: opts => createAuthService({ ...opts, tokens: {} }),
  }, { port: 0, envoy: { batchMs: 500, approvalWaitMs: 5000, budgetMs: 15000 } })));

  const sys1 = await makeSystem(clock1, messenger);
  const base = sys1.webServer.address();

  const post = async (urlPath, body, cookie = '') => {
    const res = await fetch(`${base}${urlPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie') || '';
    const sessionCookie = setCookie.split(';')[0] || '';
    return { status: res.status, body: await res.json(), cookie: sessionCookie };
  };

  try {
    // 1. Первый пользователь автоматически становится админом
    const regAdmin = await post('/api/auth/register', { email: 'boss@gate.io', name: 'Босс', password: 'password123' });
    assert.equal(regAdmin.status, 200);
    assert.equal(regAdmin.body.user.role, 'admin');
    assert.ok(regAdmin.cookie.startsWith('ig_session='));

    // 2. Второй пользователь — менеджер
    const regMgr = await post('/api/auth/register', { email: 'olga@gate.io', name: 'Ольга', password: 'password123' });
    assert.equal(regMgr.status, 200);
    assert.equal(regMgr.body.user.role, 'manager');
    const mgrId = regMgr.body.user.id;

    // Менеджер не может менять роли (403 forbidden)
    const mgrTryRole = await post('/api/team/setRole', { id: mgrId, version: 1, role: 'admin' }, regMgr.cookie);
    assert.equal(mgrTryRole.status, 403);
    assert.equal(mgrTryRole.body.code, 'forbidden');

    // Менеджер привязывает свой Telegram ID в личном кабинете
    const linked = await post('/api/team/linkMyTelegram', { telegramId: '99887766' }, regMgr.cookie);
    assert.equal(linked.status, 200);
    assert.equal(linked.body.receipt.telegramId, '99887766');

    // Админ делает Ольгу админом
    const promoted = await post('/api/team/setRole', { id: mgrId, version: 2, role: 'admin' }, regAdmin.cookie);
    assert.equal(promoted.status, 200);
    assert.equal(promoted.body.receipt.role, 'admin');

    // Ольга берёт сделку в работу и получает черновик Envoy в свой Telegram ID 99887766
    const regDeal = await post('/api/deals/register', { handle: 'creator_tg_mgr' }, regMgr.cookie);
    const dealId = regDeal.body.receipt.id;
    const takeDeal = await post('/api/deals/take', { id: dealId, version: 1 }, regMgr.cookie);
    assert.equal(takeDeal.status, 200);

    const rec = await post('/api/envoy/receive', { handle: 'creator_tg_mgr', text: 'Сколько стоит?', dealId }, regMgr.cookie);
    const turnId = rec.body.receipt.id;
    await clock1.runUntil(() => sys1.desk.waitingIds().includes(turnId), 'ждёт согласования менеджера');

    // Проверяем, что черновик отправлен именно в Telegram ID менеджера (99887766)
    assert.equal(messenger.sent.length, 1);
    assert.equal(messenger.sent[0].chatId, '99887766');
    assert.match(messenger.sent[0].text, /Черновик Envoy для @creator_tg_mgr/);

    // Отклоняем такт для чистого shutdown
    await post('/api/envoy/reject', { id: turnId, reason: 'ok' }, regMgr.cookie);
    await clock1.runUntil(() => sys1.envoy.outcomes.has(turnId), 'закрыт');
  } finally {
    await shutdown(sys1);
  }

  // Рестарт: пользователи, роли и telegramId восстанавливаются из store и логин работает
  const sys2 = await makeSystem(fakeClock(), spyMessenger());
  const base2 = sys2.webServer.address();
  try {
    const loginRes = await fetch(`${base2}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'olga@gate.io', password: 'password123' }),
    }).then(r => r.json());
    assert.equal(loginRes.ok, true);
    assert.equal(loginRes.user.role, 'admin');
    assert.equal(loginRes.user.telegramId, '99887766');
  } finally {
    await shutdown(sys2);
  }
});
