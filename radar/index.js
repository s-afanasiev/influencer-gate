// radar/index.js — корень территории Radar (поиск, обогащение и отбор инфлюенсеров)
//
// Рассказ территории (П31):
// Radar принимает кандидатов из поиска или вручную, ставит их в очередь обогащения
// (ограниченную пулом слотов внешнего API), оценивает по метрикам (подписчики, ER,
// анти-фрод) и передаёт подходящих в территорию Deals через суженное полномочие.
// Кандидат, не прошедший порог или недоступный в соцсети, штатно дисквалифицируется.

const { ActionSpec, denied } = require('../frame/action-spec');
const { makeSignal } = require('../frame/signal');
const { Candidate } = require('./candidate');
const { NODE_TYPES } = require('./vocabulary');

const HUMAN_INPUTS = ['withdraw'];

class ProcessCandidate {
  constructor({ stages }) { this.stages = stages; }
  async run(input, ctx) {
    const candidate = new Candidate(input.id, input);
    const node = ctx.parentNode.child({
      nodeType: NODE_TYPES.CANDIDATE,
      kind: 'entity',
      title: `${candidate.id} @${candidate.handle}`,
    });
    const tell = step => node.syncState({
      ...candidate.explain(),
      arc: step?.arc ?? null,
      trace: ctx.trace,
      doors: HUMAN_INPUTS.filter(inp => candidate.can(inp)).map(inp => `Radar.${inp}`),
    });
    tell();
    try {
      while (!candidate.isClosed()) {
        const fact = ctx.signal.fired
          ? { input: ctx.signal.fired }
          : await this.stages[candidate.state].run(candidate, { ...ctx, parentNode: node });
        tell(candidate.apply(fact.input, fact.facts));
      }
      return {
        ok: candidate.state === 'handed_off',
        code: candidate.state,
        detail: candidate.reason ?? candidate.error ?? candidate.dealId ?? null,
        score: candidate.score,
        dealId: candidate.dealId,
      };
    } catch (error) {
      if (!candidate.isClosed()) tell(candidate.apply('crash', { message: error.message }));
      throw error;
    }
  }
}

class Radar {
  constructor({ processCandidate, resources = [], clock, budgetMs, keep }) {
    Object.assign(this, {
      processCandidate, resources, clock, budgetMs, keep,
      node: null, seq: 0, closed: false, drained: false,
      inFlight: new Set(), live: new Map(), outcomes: new Map(),
    });
  }
  open(ctx) {
    this.node = ctx.parentNode.child({ nodeType: NODE_TYPES.ROOT, kind: 'entity', title: 'Radar — поиск кандидатов' });
    this._tell();
    this.resources.forEach(resource => resource.open({ parentNode: this.node }));
    return this;
  }
  actions() {
    const id = { id: { required: true, maxLength: 20, label: 'ID кандидата' } };
    return [
      new ActionSpec({
        name: 'Radar.submit',
        title: 'Добавить кандидата',
        permission: 'radar.write',
        input: {
          handle: { required: true, maxLength: 60, label: 'Ник (@handle)' },
          niche: { maxLength: 40, label: 'Ниша' },
          source: { oneOf: ['search', 'hashtag', 'manual'], label: 'Источник' },
        },
        output: ['Submitted', 'Denied'],
        run: (input, ctx) => this._submit(input, ctx),
      }),
      new ActionSpec({
        name: 'Radar.withdraw',
        title: 'Снять кандидата',
        permission: 'radar.write',
        input: id,
        output: ['WithdrawTaken', 'Denied'],
        run: input => this._withdraw(input),
      }),
      new ActionSpec({
        name: 'Radar.outcome',
        kind: 'query',
        title: 'Итог кандидата',
        permission: 'radar.read',
        input: id,
        output: ['Outcome', 'Pending', 'NotFound'],
        run: input => this._outcome(input),
      }),
    ];
  }
  explain() { return { accepting: !this.closed, accepted: this.seq, inFlight: this.inFlight.size }; }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this._tell();
    await Promise.all(this.inFlight);
    this.drained = true;
    this._tell();
  }

  _submit(input, ctx) {
    if (this.closed) return denied('приём кандидатов закрыт');
    const id = `R-${++this.seq}`;
    const handle = input.handle.replace(/^@+/, '');
    const deadline = this.clock.nowMs() + this.budgetMs;
    const signal = makeSignal();
    const timer = this.clock.timerAt(deadline);
    timer.fired.then(() => signal.fire('expire'));
    this.live.set(id, signal);
    const run = this.processCandidate
      .run({ id, handle, niche: input.niche || 'general', source: input.source || 'search' },
        { ...ctx, parentNode: this.node, deadline, signal, trace: id })
      .catch(error => ({ ok: false, code: 'crashed', detail: error.message }))
      .then(outcome => {
        timer.cancel();
        this.live.delete(id);
        this.outcomes.set(id, outcome);
        while (this.outcomes.size > this.keep) this.outcomes.delete(this.outcomes.keys().next().value);
        this.inFlight.delete(run);
        this._tell();
      });
    this.inFlight.add(run);
    this._tell();
    return { kind: 'Submitted', id, handle };
  }
  _withdraw({ id }) {
    const signal = this.live.get(id);
    if (!signal) return denied('кандидат не в работе: завершён или не существует');
    if (signal.fired) return denied(`кандидат уже снимается: ${signal.fired}`);
    signal.fire('withdraw');
    return { kind: 'WithdrawTaken', id };
  }
  _outcome({ id }) {
    if (this.outcomes.has(id)) return { kind: 'Outcome', id, ...this.outcomes.get(id) };
    const number = Number(id.slice(2));
    return id.startsWith('R-') && number >= 1 && number <= this.seq ? { kind: 'Pending', id } : { kind: 'NotFound', id };
  }
  _tell() {
    this.node.syncState({
      state: !this.closed ? 'accepting' : this.drained ? 'closed' : 'closing',
      doors: !this.closed ? ['Radar.submit'] : [],
      ...this.explain(),
    });
  }
}

module.exports = { Radar, ProcessCandidate };
