// test/fakes.js — подделки мира (опорный код app-frame-canon.md §3 + шпионы внешних границ П45)
const { memoryStore } = require('../world/store-memory');
const { assemble, boot, ALL_RIGHTS } = require('../assembly');

const turn = () => new Promise(resolve => setImmediate(resolve));

function fakeClock(startMs = Date.UTC(2026, 0, 1, 9)) {
  let now = startMs, seq = 0, timers = [];
  const clock = {
    nowMs: () => now,
    iso: () => new Date(now).toISOString(),
    timerAt(atMs) {
      const timer = { at: atMs, seq: seq++ };
      const fired = new Promise(resolve => { timer.resolve = resolve; });
      timers.push(timer);
      return { fired, cancel: () => { timers = timers.filter(t => t !== timer); } };
    },
    sleep(ms) { return this.timerAt(now + ms).fired; },
    pending: () => timers.length,
    async step() {
      await turn();
      if (!timers.length) return false;
      const next = [...timers].sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
      timers = timers.filter(t => t !== next);
      now = Math.max(now, next.at);
      next.resolve();
      await turn();
      return true;
    },
    async runUntil(condition, what = 'условие') {
      await turn();
      for (let guard = 0; !condition(); guard += 1) {
        if (guard > 10000 || !(await clock.step())) throw new Error(`часы: таймеры кончились, а ${what} не наступило`);
      }
    },
  };
  return clock;
}

function scriptedChance(script = {}) {
  const queues = Object.fromEntries(Object.entries(script).map(([name, answers]) => [name, [...answers]]));
  return { happens: (name, rate) => (queues[name]?.length ? queues[name].shift() : rate >= 0.5) };
}

function fakeDiscoverySource(profiles = {}) {
  return {
    async fetchProfile(handle) {
      const entry = profiles[handle];
      if (entry instanceof Error) throw entry;
      if (typeof entry === 'function') return entry(handle);
      if (entry) return entry;
      return { followers: 25000, er: 4.5, fakeScore: 0.1 };
    },
  };
}

function fakeLlm(responder = null) {
  return {
    async draftReply(req) {
      if (responder instanceof Error) throw responder;
      if (typeof responder === 'function') return responder(req);
      return {
        intent: 'reply',
        suggestedStage: 'agreed',
        draftText: `Привет, @${req.handle}! Готовы обсудить детали интеграции.`,
      };
    },
  };
}

function spyMessenger(behavior = null) {
  const sent = [];
  let seq = 0;
  return {
    sent,
    async sendMessage(payload) {
      if (behavior instanceof Error) throw behavior;
      if (typeof behavior === 'function') return behavior(payload, sent);
      sent.push({ ...payload });
      return { delivered: true, messageId: `tg-${++seq}` };
    },
  };
}

const OPERATOR = Object.freeze({ name: 'оператор', rights: ALL_RIGHTS });

function buildTestSystem({ profiles, llm, messenger, declaration } = {}) {
  const clock = fakeClock();
  const chance = scriptedChance();
  const store = memoryStore();
  const discoverySource = fakeDiscoverySource(profiles);
  const llmAdapter = fakeLlm(llm);
  const messengerSpy = spyMessenger(messenger);
  const world = { clock, chance, store, discoverySource, llm: llmAdapter, messenger: messengerSpy };
  const system = boot(assemble(world, {
    port: 0,
    radar: { enrichSlots: 1, enrichMs: 1000, budgetMs: 10000 },
    envoy: { batchMs: 1000, approvalWaitMs: 5000, budgetMs: 15000 },
    ...(declaration || {}),
  }));
  return { system, clock, store, messengerSpy, ctx: { actor: OPERATOR } };
}

module.exports = {
  turn, fakeClock, scriptedChance, fakeDiscoverySource, fakeLlm, spyMessenger, OPERATOR, buildTestSystem,
};
