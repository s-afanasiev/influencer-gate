// frame/arcs.js — опорный код из app-frame-canon.md, раздел 4
const ELSE = Object.freeze({ name: 'else', holds: () => true });

function arc(name, input, from, guard, to, event, body = () => ({})) {
  return Object.freeze({ name, input, from: Object.freeze([...from]), guard, to, event, body });
}

function derive(arcs) {
  const states = [...new Set(arcs.flatMap(a => [...a.from, a.to]))];
  const inputs = [...new Set(arcs.map(a => a.input))];
  const table = Object.fromEntries(states.map(s => [s, {}]));
  for (const a of arcs) for (const s of a.from) (table[s][a.input] = table[s][a.input] || []).push(a);
  const from = Object.fromEntries(inputs.map(i => [i, states.filter(s => table[s][i])]));
  const terminal = states.filter(s => Object.keys(table[s]).length === 0);
  const graph = arcs.flatMap(a => a.from.map(s => ({ arc: a.name, input: a.input, from: s, guard: a.guard.name, to: a.to })));
  return { arcs, states, inputs, table, from, terminal, graph };
}

function choose(derived, state, input, subject, facts) {    // первая по порядку дуга с выполненным условием; пустая клетка — null
  return ((derived.table[state] || {})[input] || []).find(a => a.guard.holds(subject, facts)) || null;
}

function orderProblems(derived) {                           // замок порядка: «иначе» одно и последнее, условия не повторяются
  const problems = [];
  for (const state of derived.states) for (const [input, cell] of Object.entries(derived.table[state])) {
    const elseAt = cell.map((a, i) => (a.guard === ELSE ? i : -1)).filter(i => i >= 0);
    if (elseAt.length !== 1) problems.push(`${state} × ${input}: «иначе» должно быть ровно одно`);
    else if (elseAt[0] !== cell.length - 1) problems.push(`${state} × ${input}: «иначе» не последнее`);
    if (new Set(cell.map(a => a.guard.name)).size !== cell.length) problems.push(`${state} × ${input}: условие повторяется`);
  }
  return problems;
}

module.exports = { ELSE, arc, derive, choose, orderProblems };
