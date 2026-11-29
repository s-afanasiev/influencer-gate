// deals/index.js — корень территории Deals (воронка, карточки и факты интеграций)
//
// Рассказ территории (П31):
// Deals — единая точка правды по жизненному циклу сделки с инфлюенсером.
// Карточка рождается в состоянии found (из Radar или входящего контакта), берётся
// менеджером в работу (открывается интеграция), проходит этапы переписки и фиксацию
// фактов (бюджет, дата, формат, публикация), может встать на паузу с причиной и
// завершается победой, отказом или архивом.

const { ActionSpec, denied } = require('../frame/action-spec');
const { Deal } = require('./deal');
const { ChatStagePolicy } = require('./policies');
const { NODE_TYPES, CHAT_STAGES, PAUSE_KINDS, FACT_KEYS, CLOSE_OUTCOMES } = require('./vocabulary');

const DOORS_BY_INPUT = Object.freeze({
  take: ['Deals.take'],
  hide: ['Deals.hide'],
  unhide: ['Deals.unhide'],
  advance: ['Deals.advance'],
  record_fact: ['Deals.recordFact'],
  pause: ['Deals.pause'],
  resume: ['Deals.resume'],
  close: ['Deals.close'],
});

function doorsFor(deal) {
  const result = [];
  for (const [input, names] of Object.entries(DOORS_BY_INPUT)) {
    if (deal.can(input)) result.push(...names);
  }
  return result;
}

class Deals {
  constructor({ store, clock = null }) {
    Object.assign(this, {
      store,
      clock,
      node: null,
      seq: 0,
      closed: false,
      deals: new Map(),
      nodes: new Map(),
    });
  }
  open(ctx) {
    this.node = ctx.parentNode.child({ nodeType: NODE_TYPES.ROOT, kind: 'entity', title: 'Deals — воронка сделок' });
    this._tell();
    return this;
  }
  async restore() {
    if (!this.store || typeof this.store.listDeals !== 'function') return { restored: 0, skippedClosed: 0 };
    const rows = await this.store.listDeals();
    let restored = 0;
    let skippedClosed = 0;
    for (const row of rows) {
      if (!row || typeof row.id !== 'string') continue;
      const match = /^D-(\d+)$/.exec(row.id);
      if (match) this.seq = Math.max(this.seq, Number(match[1]));
      const deal = Deal.fromSnapshot(row);
      if (deal.isClosed()) {
        skippedClosed += 1;
        continue;
      }
      if (this.deals.has(deal.id)) continue;
      this.deals.set(deal.id, deal);
      const node = this.node.child({ nodeType: NODE_TYPES.DEAL, kind: 'entity', title: `${deal.id} @${deal.handle}` });
      this.nodes.set(deal.id, node);
      this._syncDeal(deal, null, deal.id);
      restored += 1;
    }
    this._tell();
    return { restored, skippedClosed };
  }
  actions() {
    const idVer = {
      id: { required: true, maxLength: 20, fromNode: true },
      version: { type: 'number', fromNode: true },
    };
    return [
      new ActionSpec({
        name: 'Deals.register',
        title: 'Создать сделку',
        permission: 'deals.write',
        input: {
          handle: { required: true, maxLength: 60, label: 'Ник (@handle)' },
          chatId: { maxLength: 40, label: 'Telegram chat_id' },
          source: { oneOf: ['radar', 'inbound', 'manual'], label: 'Источник' },
          niche: { maxLength: 60, label: 'Ниша' },
          estimatedCost: { maxLength: 40, label: 'Стоимость' },
          followers: { type: 'number', label: 'Подписчики' },
          er: { type: 'number', label: 'ER %' },
          score: { type: 'number', label: 'Скор' },
        },
        output: ['Registered', 'Denied'],
        run: (input, ctx) => this._register(input, ctx),
      }),
      new ActionSpec({
        name: 'Deals.take',
        title: 'Работаем',
        permission: 'deals.write',
        input: { ...idVer, manager: { maxLength: 60, label: 'Менеджер' } },
        output: ['Taken', 'Denied'],
        run: (input, ctx) => this._transition(
          input,
          'take',
          { manager: input.manager || ctx?.actor?.name || 'оператор', at: this.clock?.iso() || null },
          'Taken',
        ),
      }),
      new ActionSpec({
        name: 'Deals.hide',
        title: 'Скрыть',
        permission: 'deals.write',
        input: { ...idVer, note: { maxLength: 160, label: 'Причина' } },
        output: ['Hidden', 'Denied'],
        run: input => this._transition(input, 'hide', { note: input.note }, 'Hidden'),
      }),
      new ActionSpec({
        name: 'Deals.unhide',
        title: 'Вернуть в Найдено',
        permission: 'deals.write',
        input: idVer,
        output: ['Unhidden', 'Denied'],
        run: input => this._transition(input, 'unhide', {}, 'Unhidden'),
      }),
      new ActionSpec({
        name: 'Deals.advance',
        title: 'Этап переписки',
        permission: 'deals.write',
        input: { ...idVer, chatStage: { required: true, oneOf: CHAT_STAGES, label: 'Этап' } },
        output: ['StageUpdated', 'Denied'],
        run: input => this._advance(input),
      }),
      new ActionSpec({
        name: 'Deals.recordFact',
        title: 'Записать факт',
        permission: 'deals.write',
        input: {
          ...idVer,
          factKey: { required: true, oneOf: FACT_KEYS, label: 'Факт' },
          factValue: { required: true, maxLength: 200, label: 'Значение' },
        },
        output: ['FactRecorded', 'Denied'],
        run: input => this._transition(input, 'record_fact', { factKey: input.factKey, factValue: input.factValue }, 'FactRecorded'),
      }),
      new ActionSpec({
        name: 'Deals.pause',
        title: 'На паузу',
        permission: 'deals.write',
        input: {
          ...idVer,
          pauseKind: { required: true, oneOf: PAUSE_KINDS, label: 'Причина' },
          pauseReason: { maxLength: 160, label: 'Комментарий' },
        },
        output: ['Paused', 'Denied'],
        run: input => this._transition(input, 'pause', { pauseKind: input.pauseKind, pauseReason: input.pauseReason }, 'Paused'),
      }),
      new ActionSpec({
        name: 'Deals.resume',
        title: 'Снять с паузы',
        permission: 'deals.write',
        input: idVer,
        output: ['Resumed', 'Denied'],
        run: input => this._transition(input, 'resume', {}, 'Resumed'),
      }),
      new ActionSpec({
        name: 'Deals.close',
        title: 'Закрыть сделку',
        permission: 'deals.write',
        input: {
          ...idVer,
          outcome: { required: true, oneOf: CLOSE_OUTCOMES, label: 'Исход' },
          note: { maxLength: 200, label: 'Комментарий' },
        },
        output: ['Closed', 'Denied'],
        run: input => this._closeDeal(input),
      }),
      new ActionSpec({
        name: 'Deals.linkChat',
        title: 'Привязать Telegram chat_id',
        permission: 'deals.write',
        input: {
          id: { required: true, maxLength: 20, fromNode: true },
          chatId: { required: true, maxLength: 40, label: 'Telegram chat_id' },
        },
        output: ['ChatLinked', 'Denied'],
        run: input => this._linkChat(input),
      }),
      new ActionSpec({
        name: 'Deals.findActive',
        kind: 'query',
        title: 'Найти активную сделку',
        permission: 'deals.read',
        input: {
          handle: { maxLength: 60, label: 'Ник (@handle)' },
          chatId: { maxLength: 40, label: 'Telegram chat_id' },
        },
        output: ['Deal', 'NotFound'],
        run: input => this._findActive(input),
      }),
      new ActionSpec({
        name: 'Deals.inspect',
        kind: 'query',
        title: 'Карточка сделки',
        permission: 'deals.read',
        input: { id: { required: true, maxLength: 20, label: 'ID сделки' } },
        output: ['Deal', 'NotFound'],
        run: input => this._inspect(input),
      }),
    ];
  }
  explain() {
    const all = [...this.deals.values()];
    return {
      accepting: !this.closed,
      total: all.length,
      working: all.filter(d => d.state === 'working').length,
      paused: all.filter(d => d.state === 'paused').length,
    };
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this._tell();
  }

  async _register(input, ctx) {
    if (this.closed) return denied('приём сделок закрыт');
    const handle = input.handle.replace(/^@+/, '');
    const chatId = input.chatId ? String(input.chatId).trim() : null;
    const existing = [...this.deals.values()].find(
      d => !d.isClosed() && (d.handle === handle || (chatId && d.chatId === chatId)),
    );
    if (existing) return denied(`активная сделка для @${handle} уже есть: ${existing.id}`);
    const id = `D-${++this.seq}`;
    const deal = new Deal(id, { ...input, handle, chatId });
    this.deals.set(id, deal);
    const node = this.node.child({ nodeType: NODE_TYPES.DEAL, kind: 'entity', title: `${id} @${handle}` });
    this.nodes.set(id, node);
    this._syncDeal(deal, null, ctx?.trace || id);
    if (this.store) await this.store.saveDeal(deal.snapshot());
    this._tell();
    return { kind: 'Registered', id, handle, chatId: deal.chatId, state: deal.state, version: deal.version };
  }

  async _linkChat({ id, chatId }) {
    if (this.closed) return denied('территория Deals закрыта');
    const deal = this.deals.get(id);
    if (!deal) return denied(`сделка ${id} не найдена`);
    if (deal.isClosed()) return denied(`сделка ${id} уже закрыта`);
    const normalized = String(chatId).trim();
    if (!normalized) return denied('chatId не может быть пустым');
    deal.linkChat(normalized);
    this._syncDeal(deal, null);
    if (this.store) await this.store.saveDeal(deal.snapshot());
    return { kind: 'ChatLinked', id: deal.id, chatId: deal.chatId, version: deal.version };
  }

  _findActive({ handle, chatId }) {
    const cleanHandle = handle ? handle.replace(/^@+/, '') : null;
    const cleanChatId = chatId ? String(chatId).trim() : null;
    const active = [...this.deals.values()].filter(d => !d.isClosed());
    const found = (cleanChatId && active.find(d => d.chatId === cleanChatId))
      || (cleanHandle && active.find(d => d.handle === cleanHandle))
      || null;
    return found ? { kind: 'Deal', deal: { ...found.explain(), facts: { ...found.facts } } } : { kind: 'NotFound' };
  }

  async _advance(input) {
    const deal = this.deals.get(input.id);
    if (!deal) return denied(`сделка ${input.id} не найдена`);
    const verdict = ChatStagePolicy.check(deal, input.chatStage);
    if (!verdict.allowed) return denied(verdict.reason);
    return this._transition(input, 'advance', { chatStage: input.chatStage, at: this.clock?.iso() || null }, 'StageUpdated');
  }

  async _closeDeal(input) {
    const deal = this.deals.get(input.id);
    if (!deal) return denied(`сделка ${input.id} не найдена`);
    if (input.outcome === 'won' && !deal.hasOpenIntegration()) {
      return denied('нельзя закрыть в успех без взятия в работу');
    }
    return this._transition(input, 'close', { outcome: input.outcome, note: input.note }, 'Closed');
  }

  async _transition(input, arcInput, facts, receiptKind) {
    if (this.closed) return denied('территория Deals закрыта');
    const deal = this.deals.get(input.id);
    if (!deal) return denied(`сделка ${input.id} не найдена`);
    if (input.version !== undefined && input.version !== deal.version) {
      return denied(`устаревшая версия: пришла ${input.version}, текущая ${deal.version}`);
    }
    if (!deal.can(arcInput)) {
      return denied(`переход «${arcInput}» из состояния «${deal.state}» запрещён`);
    }
    const step = deal.apply(arcInput, facts);
    this._syncDeal(deal, step);
    if (this.store) await this.store.saveDeal(deal.snapshot());
    this._tell();
    return { kind: receiptKind, id: deal.id, state: deal.state, arc: step.arc, version: deal.version };
  }

  _inspect({ id }) {
    const deal = this.deals.get(id);
    return deal ? { kind: 'Deal', deal: { ...deal.explain(), facts: { ...deal.facts } } } : { kind: 'NotFound', id };
  }

  _syncDeal(deal, step, trace = null) {
    const node = this.nodes.get(deal.id);
    if (!node) return;
    node.syncState({
      ...deal.explain(),
      arc: step?.arc ?? null,
      ...(trace ? { trace } : {}),
      doors: doorsFor(deal),
    });
  }

  _tell() {
    this.node.syncState({
      state: this.closed ? 'closed' : 'accepting',
      doors: !this.closed ? ['Deals.register'] : [],
      ...this.explain(),
    });
  }
}

module.exports = { Deals, doorsFor };
