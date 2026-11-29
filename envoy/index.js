// envoy/index.js — корень территории Envoy (персона-переговорщик в мессенджере)
//
// Рассказ территории (П31):
// Envoy ведёт диалог с инфлюенсером от лица представителя: копит входящие сообщения
// окном, разбирает смысл и готовит черновик ответа через ИИ, ждёт решения менеджера
// (одобрить, поправить или отклонить) в рамках бюджета и доставляет ответ в мессенджер.
// Если канал или 24-часовое окно недоступны, исходящее уходит в очередь доставки.

const { ActionSpec, denied } = require('../frame/action-spec');
const { makeSignal } = require('../frame/signal');
const { DialogueTurn } = require('./dialogue-turn');
const { PersonaConfig } = require('./persona');
const { NODE_TYPES } = require('./vocabulary');

const DOORS_BY_INPUT = Object.freeze({
  decide: ['Envoy.approve', 'Envoy.reject'],
  withdraw: ['Envoy.withdraw'],
});

function doorsFor(turn) {
  const result = [];
  for (const [input, names] of Object.entries(DOORS_BY_INPUT)) {
    if (turn.can(input)) result.push(...names);
  }
  return result;
}

class OutboundQueue {
  constructor() {
    Object.assign(this, { seq: 0, items: [], node: null });
  }
  open(ctx) {
    this.node = ctx.parentNode.child({ nodeType: NODE_TYPES.QUEUE, kind: 'entity', title: 'Очередь недоставленных' });
    this._tell();
    return this;
  }
  enqueue({ turnId, handle, text, reason }) {
    const item = { id: `Q-${++this.seq}`, turnId, handle, text, reason };
    this.items.push(item);
    this._tell();
    return item;
  }
  explain() { return { pending: this.items.length, totalQueued: this.seq }; }
  _tell() {
    if (this.node) this.node.syncState({ state: this.items.length ? 'pending' : 'empty', ...this.explain() });
  }
}

class HandleTurn {
  constructor({ stages }) { this.stages = stages; }
  async run(input, ctx) {
    const turn = new DialogueTurn(input.id, input);
    const node = ctx.parentNode.child({
      nodeType: NODE_TYPES.TURN,
      kind: 'entity',
      title: `${turn.id} @${turn.handle}`,
    });
    const tell = step => node.syncState({
      ...turn.explain(),
      arc: step?.arc ?? null,
      trace: ctx.trace,
      doors: doorsFor(turn),
    });
    tell();
    try {
      while (!turn.isClosed()) {
        const fact = ctx.signal.fired
          ? { input: ctx.signal.fired }
          : await this.stages[turn.state].run(turn, { ...ctx, parentNode: node });
        tell(turn.apply(fact.input, fact.facts));
      }
      return {
        ok: turn.state === 'delivered',
        code: turn.state,
        detail: turn.reason ?? turn.error ?? turn.messageId ?? turn.queueId ?? null,
        messageId: turn.messageId,
        queueId: turn.queueId,
      };
    } catch (error) {
      if (!turn.isClosed()) tell(turn.apply('crash', { message: error.message }));
      throw error;
    }
  }
}

class Envoy {
  constructor({ handleTurn, desk, outboundQueue, clock, store = null, budgetMs, keep }) {
    Object.assign(this, {
      handleTurn, desk, outboundQueue, clock, store, budgetMs, keep,
      node: null, personaNode: null, seq: 0, closed: false, drained: false,
      inFlight: new Set(), live: new Map(), outcomes: new Map(),
      persona: new PersonaConfig(),
    });
  }
  open(ctx) {
    this.node = ctx.parentNode.child({ nodeType: NODE_TYPES.ROOT, kind: 'entity', title: 'Envoy — диалоги в мессенджере' });
    this._tell();
    this.personaNode = this.node.child({ nodeType: NODE_TYPES.PERSONA, kind: 'entity', title: 'Настройки персоны Envoy' });
    this._tellPersona();
    this.outboundQueue.open({ parentNode: this.node });
    return this;
  }
  async restore() {
    if (!this.store || typeof this.store.getSetting !== 'function') return { restored: false };
    const saved = await this.store.getSetting('envoy.persona');
    if (!saved) return { restored: false };
    this.persona = PersonaConfig.fromSnapshot(saved);
    this._tellPersona();
    return { restored: true };
  }
  actions() {
    const id = { id: { required: true, maxLength: 20, fromNode: true } };
    return [
      new ActionSpec({
        name: 'Envoy.updatePersona',
        title: 'Сохранить настройки Envoy',
        permission: 'envoy.write',
        input: {
          context: { maxLength: 2000, multiline: true, label: 'Первоначальный контекст' },
          prohibitions: { maxLength: 1000, multiline: true, label: 'Список запретов' },
          instagramGreeting: { maxLength: 1000, multiline: true, label: 'Шаблон приветствия (Instagram)' },
          telegramGreeting: { maxLength: 1000, multiline: true, label: 'Шаблон приветствия (Telegram)' },
        },
        output: ['PersonaUpdated', 'Denied'],
        run: input => this._updatePersona(input),
      }),
      new ActionSpec({
        name: 'Envoy.receive',
        title: 'Входящее сообщение',
        permission: 'envoy.write',
        input: {
          handle: { required: true, maxLength: 60, label: 'Ник (@handle)' },
          text: { required: true, maxLength: 1000, label: 'Текст сообщения' },
          dealId: { maxLength: 20, label: 'ID сделки' },
          chatId: { maxLength: 40, label: 'Telegram chat_id' },
        },
        output: ['Received', 'Denied'],
        run: (input, ctx) => this._receive(input, ctx),
      }),
      new ActionSpec({
        name: 'Envoy.approve',
        title: 'Одобрить ответ',
        permission: 'envoy.write',
        input: { ...id, editedText: { maxLength: 1000, label: 'Правка (необяз.)' } },
        output: ['Approved', 'Denied'],
        run: (input, ctx) => this._approve(input, ctx),
      }),
      new ActionSpec({
        name: 'Envoy.reject',
        title: 'Отклонить черновик',
        permission: 'envoy.write',
        input: { ...id, reason: { maxLength: 200, label: 'Причина' } },
        output: ['Rejected', 'Denied'],
        run: input => this._reject(input),
      }),
      new ActionSpec({
        name: 'Envoy.withdraw',
        title: 'Снять такт',
        permission: 'envoy.write',
        input: id,
        output: ['WithdrawTaken', 'Denied'],
        run: input => this._withdraw(input),
      }),
      new ActionSpec({
        name: 'Envoy.outcome',
        kind: 'query',
        title: 'Итог такта',
        permission: 'envoy.read',
        input: { id: { required: true, maxLength: 20, label: 'ID такта' } },
        output: ['Outcome', 'Pending', 'NotFound'],
        run: input => this._outcome(input),
      }),
    ];
  }
  explain() {
    return {
      accepting: !this.closed,
      accepted: this.seq,
      inFlight: this.inFlight.size,
      awaitingManager: this.desk.waitingIds().length,
    };
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this._tell();
    this._tellPersona();
    await Promise.all(this.inFlight);
    this.drained = true;
    this._tell();
  }

  async _updatePersona(input) {
    if (this.closed) return denied('территория Envoy закрыта');
    const step = this.persona.apply('update', input);
    this._tellPersona(step);
    if (this.store?.saveSetting) await this.store.saveSetting('envoy.persona', this.persona.snapshot());
    return { kind: 'PersonaUpdated', version: this.persona.version };
  }

  _tellPersona(step = null) {
    if (!this.personaNode) return;
    this.personaNode.syncState({
      ...this.persona.explain(),
      arc: step?.arc ?? null,
      doors: !this.closed ? ['Envoy.updatePersona'] : [],
    });
  }

  _receive(input, ctx) {
    if (this.closed) return denied('приём сообщений закрыт');
    const id = `E-${++this.seq}`;
    const handle = input.handle.replace(/^@+/, '');
    const deadline = this.clock.nowMs() + this.budgetMs;
    const signal = makeSignal();
    const timer = this.clock.timerAt(deadline);
    timer.fired.then(() => signal.fire('expire'));
    this.live.set(id, signal);
    const run = this.handleTurn
      .run({ id, handle, text: input.text, dealId: input.dealId || null, chatId: input.chatId ? String(input.chatId) : null },
        { ...ctx, parentNode: this.node, deadline, signal, trace: input.dealId || id })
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
    return { kind: 'Received', id, handle };
  }
  _approve({ id, editedText }, ctx) {
    const ok = this.desk.answer(id, {
      decision: 'approve',
      finalText: editedText || null,
      approvedBy: ctx?.actor?.name || 'manager',
    });
    if (!ok) return denied(`такт ${id} не ждёт согласования`);
    return { kind: 'Approved', id };
  }
  _reject({ id, reason }) {
    const ok = this.desk.answer(id, { decision: 'reject', reason: reason || 'отклонено менеджером' });
    if (!ok) return denied(`такт ${id} не ждёт согласования`);
    return { kind: 'Rejected', id };
  }
  _withdraw({ id }) {
    const signal = this.live.get(id);
    if (!signal) return denied('такт не в работе: завершён или не существует');
    if (signal.fired) return denied(`такт уже снимается: ${signal.fired}`);
    signal.fire('withdraw');
    return { kind: 'WithdrawTaken', id };
  }
  _outcome({ id }) {
    if (this.outcomes.has(id)) return { kind: 'Outcome', id, ...this.outcomes.get(id) };
    const number = Number(id.slice(2));
    return id.startsWith('E-') && number >= 1 && number <= this.seq ? { kind: 'Pending', id } : { kind: 'NotFound', id };
  }
  _tell() {
    this.node.syncState({
      state: !this.closed ? 'accepting' : this.drained ? 'closed' : 'closing',
      doors: !this.closed ? ['Envoy.receive'] : [],
      ...this.explain(),
    });
  }
}

module.exports = { Envoy, HandleTurn, OutboundQueue, doorsFor };
