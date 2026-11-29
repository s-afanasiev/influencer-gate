// test/radar-search.test.js — замки циклического поиска Radar (SearchLoop, ротация хештегов, HikerAPI, персистентность настроек)
const test = require('node:test');
const assert = require('node:assert/strict');
const { orderProblems } = require('../frame/arcs');
const { SearchLoop, AUTOMATON } = require('../radar/search-loop');
const { hikerApiSource } = require('../world/discovery-source');
const { memoryStore } = require('../world/store-memory');
const { assemble, boot, serve, shutdown } = require('../assembly');
const { fakeClock, scriptedChance, fakeLlm, spyMessenger, OPERATOR } = require('./fakes');

test('SearchLoop: orderProblems пуст и ротация очереди хештегов/ключевых слов циклична', () => {
  assert.deepEqual(orderProblems(AUTOMATON), []);
  const loop = new SearchLoop();
  assert.equal(loop.state, 'stopped');
  loop.apply('configure', { hashtags: '#строительство, ремонт', keywords: 'прораб', minFollowers: 10000, intervalMinutes: 30 });
  assert.deepEqual(loop.hashtags, ['#строительство', '#ремонт']);
  assert.deepEqual(loop.keywords, ['прораб']);
  assert.equal(loop.currentTarget().value, '#строительство');

  loop.apply('start');
  assert.equal(loop.state, 'running');
  loop.apply('tick', { query: '#строительство', foundCount: 2 });
  assert.equal(loop.currentTarget().value, '#ремонт');
  loop.apply('tick', { query: '#ремонт', foundCount: 1 });
  assert.equal(loop.currentTarget().value, 'прораб');
  loop.apply('tick', { query: 'прораб', foundCount: 0 });
  assert.equal(loop.currentTarget().value, '#строительство');

  loop.apply('stop');
  assert.equal(loop.state, 'stopped');
});

test('Radar SearchLoop: циклический поиск переключает хештеги каждый цикл, передаёт блогеров в Deals и сохраняет критерии при рестарте', async () => {
  const store = memoryStore();
  const queries = [];
  const makeDiscovery = () => ({
    async searchByHashtag(tag) {
      queries.push(`tag:${tag}`);
      if (tag === '#строительство') return [{ handle: 'builder_one' }];
      if (tag === '#ремонт') return [{ handle: 'remont_pro' }];
      return [];
    },
    async searchByKeyword(kw) {
      queries.push(`kw:${kw}`);
      return [{ handle: 'prorab_msk' }];
    },
    async fetchProfile() {
      return { followers: 30000, er: 4.5, fakeScore: 0.1 };
    },
  });

  const clock = fakeClock();
  const sys1 = await serve(boot(assemble({
    clock,
    chance: scriptedChance(),
    store,
    discoverySource: makeDiscovery(),
    llm: fakeLlm(),
    messenger: spyMessenger(),
  }, { port: 0, radar: { enrichSlots: 2, enrichMs: 500, budgetMs: 10000 } })));
  const ctx = { actor: OPERATOR };

  try {
    // Без хештегов и ключевых слов старт запрещён
    const deniedStart = await sys1.actions['Radar.startSearch'].call({}, ctx);
    assert.equal(deniedStart.ok, false);
    assert.equal(deniedStart.code, 'denied');

    // Задаём критерии поиска
    const cfg = await sys1.actions['Radar.configureSearch'].call({
      language: 'ru',
      countries: 'RU, BY',
      minFollowers: 10000,
      hashtags: '#строительство, #ремонт',
      keywords: 'прораб',
      intervalMinutes: 10,
    }, ctx);
    assert.equal(cfg.ok, true);

    // Запускаем цикл
    const started = await sys1.actions['Radar.startSearch'].call({}, ctx);
    assert.equal(started.ok, true);

    // Прогоняем 2 цикла (интервал 10 минут)
    await clock.runUntil(() => sys1.radar.searchLoop.cyclesRun >= 2, '2 цикла поиска');
    assert.deepEqual(queries.slice(0, 2), ['tag:#строительство', 'tag:#ремонт']);

    // Ждём завершения обогащения и передачи в Deals
    await clock.runUntil(() => sys1.deals.deals.size >= 2, '2 сделки созданы из циклов Radar');
    const handles = [...sys1.deals.deals.values()].map(d => d.handle).sort();
    assert.deepEqual(handles, ['builder_one', 'remont_pro']);

    // Останавливаем поиск
    const stopped = await sys1.actions['Radar.stopSearch'].call({}, ctx);
    assert.equal(stopped.ok, true);
    assert.equal(sys1.radar.searchLoop.state, 'stopped');
  } finally {
    await shutdown(sys1);
  }

  // Рестарт: критерии и курсор (на 'прораб') восстанавливаются из store
  const sys2 = await serve(boot(assemble({
    clock: fakeClock(),
    chance: scriptedChance(),
    store,
    discoverySource: makeDiscovery(),
    llm: fakeLlm(),
    messenger: spyMessenger(),
  }, { port: 0 })));
  try {
    assert.equal(sys2.radar.searchLoop.language, 'ru');
    assert.equal(sys2.radar.searchLoop.countries, 'RU, BY');
    assert.equal(sys2.radar.searchLoop.minFollowers, 10000);
    assert.equal(sys2.radar.searchLoop.currentTarget().value, 'прораб');
    assert.equal(sys2.radar.searchLoop.state, 'stopped');
  } finally {
    await shutdown(sys2);
  }
});

test('world/discovery-source: HikerAPI разбирает вложенный ответ хештега, поиск по ключу и считает ER по публикациям', async () => {
  const calls = [];
  const fakeFetch = async url => {
    calls.push(url);
    if (url.includes('/v2/hashtag/medias/recent')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            response: {
              sections: [
                { layout_content: { medias: [{ media: { user: { username: 'stroy_master', full_name: 'Строй' } } }] } },
                { layout_content: { medias: [{ media: { user: { username: 'stroy_master' } } }, { media: { user: { username: 'arch_pro' } } }] } },
              ],
            },
          };
        },
      };
    }
    if (url.includes('/v2/search/users')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { users: [{ username: 'design_home', is_private: false }, { username: 'closed_acc', is_private: true }] };
        },
      };
    }
    if (url.includes('/v2/user/by/username')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { user: { pk: '999', username: 'stroy_master', follower_count: 10000, following_count: 400, is_private: false } };
        },
      };
    }
    if (url.includes('/v1/user/medias/chunk')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return [[{ like_count: 450, comment_count: 50 }, { like_count: 250, comment_count: 50 }], 'cursor-1'];
        },
      };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  const api = hikerApiSource({ apiKey: 'test-key', baseUrl: 'https://api.hikerapi.com', fetchImpl: fakeFetch });
  const byTag = await api.searchByHashtag('#строительство');
  assert.deepEqual(byTag.map(x => x.handle), ['stroy_master', 'arch_pro']);

  const byKw = await api.searchByKeyword('дизайн');
  assert.deepEqual(byKw.map(x => x.handle), ['design_home']);

  const profile = await api.fetchProfile('@stroy_master');
  assert.equal(profile.followers, 10000);
  assert.equal(profile.er, 4); // ((500 + 300) / 2) / 10000 * 100 = 4.0%
  assert.equal(profile.fakeScore, 0.1);
});

test('Radar SearchLoop: жёстко ограничивает анализ первыми 10 блогерами за цикл, даже если найдено 100', async () => {
  const clock = fakeClock();
  const hundred = Array.from({ length: 100 }, (_, i) => ({ handle: `bulk_user_${i + 1}` }));
  const sys = await serve(boot(assemble({
    clock,
    chance: scriptedChance(),
    store: memoryStore(),
    discoverySource: {
      async searchByHashtag() { return hundred; },
      async fetchProfile() { return { followers: 20000, er: 4.0, fakeScore: 0.1 }; },
    },
    llm: fakeLlm(),
    messenger: spyMessenger(),
  }, { port: 0, radar: { enrichSlots: 2, enrichMs: 200, budgetMs: 30000, maxPerCycle: 10 } })));
  const ctx = { actor: OPERATOR };
  try {
    await sys.actions['Radar.configureSearch'].call({ hashtags: '#тест', intervalMinutes: 60 }, ctx);
    await sys.actions['Radar.startSearch'].call({}, ctx);
    await clock.runUntil(() => sys.radar.searchLoop.cyclesRun >= 1, '1 цикл завершён');
    assert.equal(sys.radar.searchLoop.lastFoundCount, 10);
    assert.equal(sys.radar.seq, 10);
    await sys.actions['Radar.stopSearch'].call({}, ctx);
    await clock.runUntil(() => sys.radar.inFlight.size === 0, 'все 10 кандидатов обработаны');
    assert.equal(sys.deals.deals.size, 10);
  } finally {
    await shutdown(sys);
  }
});
