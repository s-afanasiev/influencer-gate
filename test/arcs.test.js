// test/arcs.test.js — замки автоматов сущностей (П49): порядок, аварийные дуги, достижимость
const test = require('node:test');
const assert = require('node:assert/strict');
const { orderProblems } = require('../frame/arcs');
const RADAR = require('../radar/candidate');
const DEALS = require('../deals/deal');
const ENVOY = require('../envoy/dialogue-turn');

test('orderProblems пуст для всех трёх автоматов сущностей', () => {
  assert.deepEqual(orderProblems(RADAR.AUTOMATON), []);
  assert.deepEqual(orderProblems(DEALS.AUTOMATON), []);
  assert.deepEqual(orderProblems(ENVOY.AUTOMATON), []);
});

test('аварийные и отмены объявлены из всех живых состояний процессных сущностей', () => {
  for (const mod of [RADAR, ENVOY]) {
    for (const input of ['expire', 'withdraw', 'crash']) {
      for (const state of mod.LIVE) {
        assert.ok(mod.AUTOMATON.from[input].includes(state), `нет дуги ${input} из ${state}`);
      }
    }
  }
});

test('Candidate: каждая дуга достижима из каждого объявленного состояния и изоморфна таблице', () => {
  const hit = new Set();
  const track = (c, input, facts) => {
    const from = c.state;
    const step = c.apply(input, facts);
    const decl = RADAR.AUTOMATON.graph.find(g => g.arc === step.arc && g.from === from && g.to === step.to);
    assert.ok(decl, `шаг ${step.arc}: ${from}→${step.to} отсутствует в графе`);
    hit.add(`${step.arc}@${from}`);
    return step;
  };

  // Путь успеха: discovered → enriching → scoring → handed_off
  let c = new RADAR.Candidate('R-1', { handle: 'a' });
  track(c, 'enrich'); track(c, 'enriched', { followers: 10000, er: 4 }); track(c, 'scored', { qualified: true, score: 80 });
  assert.equal(c.isClosed(), true);

  // Профиль недоступен
  c = new RADAR.Candidate('R-2', { handle: 'b' });
  track(c, 'enrich'); track(c, 'enriched', { unreachable: true });

  // Низкое качество
  c = new RADAR.Candidate('R-3', { handle: 'c' });
  track(c, 'enrich'); track(c, 'enriched', { followers: 100, er: 1 }); track(c, 'scored', { qualified: false, score: 20 });

  // expire / withdraw / crash из каждого живого состояния
  for (const input of ['expire', 'withdraw', 'crash']) {
    c = new RADAR.Candidate('R-d', { handle: 'd' }); track(c, input, { message: 'boom' });
    c = new RADAR.Candidate('R-e', { handle: 'e' }); track(c, 'enrich'); track(c, input, { message: 'boom' });
    c = new RADAR.Candidate('R-s', { handle: 's' }); track(c, 'enrich'); track(c, 'enriched', {}); track(c, input, { message: 'boom' });
  }

  for (const g of RADAR.AUTOMATON.graph) {
    assert.ok(hit.has(`${g.arc}@${g.from}`), `непокрытая дуга Candidate: ${g.arc} из ${g.from}`);
  }
});

test('Deal: каждая дуга достижима из каждого объявленного состояния и изоморфна таблице', () => {
  const hit = new Set();
  const track = (d, input, facts) => {
    const from = d.state;
    const step = d.apply(input, facts);
    const decl = DEALS.AUTOMATON.graph.find(g => g.arc === step.arc && g.from === from && g.to === step.to);
    assert.ok(decl, `шаг ${step.arc}: ${from}→${step.to} отсутствует в графе`);
    hit.add(`${step.arc}@${from}`);
    return step;
  };

  let d = new DEALS.Deal('D-1', { handle: 'a' });
  track(d, 'hide', { note: 'не по теме' });
  track(d, 'unhide');
  track(d, 'take', { manager: 'm' });
  track(d, 'advance', { chatStage: 'agreed' });
  track(d, 'record_fact', { factKey: 'budget', factValue: '500$' });
  track(d, 'pause', { pauseKind: 'ours_price' });
  track(d, 'resume');
  track(d, 'close', { outcome: 'won' });

  // close_won из paused
  d = new DEALS.Deal('D-2', { handle: 'b' });
  track(d, 'take', { manager: 'm' }); track(d, 'pause', { pauseKind: 'theirs_busy' }); track(d, 'close', { outcome: 'won' });

  // close_rejected и archive из всех трёх живых состояний
  for (const outcome of ['rejected', 'archived']) {
    d = new DEALS.Deal('D-f', { handle: 'f' }); track(d, 'close', { outcome });
    d = new DEALS.Deal('D-w', { handle: 'w' }); track(d, 'take', { manager: 'm' }); track(d, 'close', { outcome });
    d = new DEALS.Deal('D-p', { handle: 'p' }); track(d, 'take', { manager: 'm' }); track(d, 'pause', { pauseKind: 'ours_budget' }); track(d, 'close', { outcome });
  }

  for (const g of DEALS.AUTOMATON.graph) {
    assert.ok(hit.has(`${g.arc}@${g.from}`), `непокрытая дуга Deal: ${g.arc} из ${g.from}`);
  }
});

test('DialogueTurn: каждая дуга достижима из каждого объявленного состояния и изоморфна таблице', () => {
  const hit = new Set();
  const track = (t, input, facts) => {
    const from = t.state;
    const step = t.apply(input, facts);
    const decl = ENVOY.AUTOMATON.graph.find(g => g.arc === step.arc && g.from === from && g.to === step.to);
    assert.ok(decl, `шаг ${step.arc}: ${from}→${step.to} отсутствует в графе`);
    hit.add(`${step.arc}@${from}`);
    return step;
  };

  let t = new ENVOY.DialogueTurn('E-1', { handle: 'a', text: 'hi' });
  track(t, 'batch_ready', { messages: ['hi'] });
  track(t, 'draft_ready', { draftText: 'ok' });
  track(t, 'decide', { decision: 'approve' });
  track(t, 'delivered', { messageId: 'm1' });

  t = new ENVOY.DialogueTurn('E-2', { handle: 'b', text: 'hi' });
  track(t, 'batch_ready', {}); track(t, 'draft_ready', {}); track(t, 'decide', { decision: 'reject' });

  t = new ENVOY.DialogueTurn('E-3', { handle: 'c', text: 'hi' });
  track(t, 'batch_ready', {}); track(t, 'draft_ready', {}); track(t, 'decide', { timedOut: true });

  t = new ENVOY.DialogueTurn('E-4', { handle: 'd', text: 'hi' });
  track(t, 'batch_ready', {}); track(t, 'draft_ready', {}); track(t, 'decide', { decision: 'approve' }); track(t, 'delivered', { channelDown: true });

  for (const input of ['expire', 'withdraw', 'crash']) {
    t = new ENVOY.DialogueTurn('E-a', { handle: 'x', text: 'hi' }); track(t, input, { message: 'err' });
    t = new ENVOY.DialogueTurn('E-n', { handle: 'x', text: 'hi' }); track(t, 'batch_ready', {}); track(t, input, { message: 'err' });
    t = new ENVOY.DialogueTurn('E-w', { handle: 'x', text: 'hi' }); track(t, 'batch_ready', {}); track(t, 'draft_ready', {}); track(t, input, { message: 'err' });
    t = new ENVOY.DialogueTurn('E-d', { handle: 'x', text: 'hi' }); track(t, 'batch_ready', {}); track(t, 'draft_ready', {}); track(t, 'decide', {}); track(t, input, { message: 'err' });
  }

  for (const g of ENVOY.AUTOMATON.graph) {
    assert.ok(hit.has(`${g.arc}@${g.from}`), `непокрытая дуга DialogueTurn: ${g.arc} из ${g.from}`);
  }
});
