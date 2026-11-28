// envoy/dialogue-turn.js — сущность DialogueTurn и её объявленные дуги (П49)
const { ELSE, arc, derive, choose } = require('../frame/arcs');

const BIRTH = Object.freeze({ to: 'accumulating', event: 'TurnOpened' });

const MANAGER_REJECTED = Object.freeze({
  name: 'manager_rejected',
  holds: (_turn, facts) => facts.decision === 'reject',
});

const MANAGER_TIMED_OUT = Object.freeze({
  name: 'manager_timed_out',
  holds: (_turn, facts) => facts.timedOut === true,
});

const CHANNEL_UNAVAILABLE = Object.freeze({
  name: 'channel_unavailable',
  holds: (_turn, facts) => facts.channelDown === true,
});

const LIVE = Object.freeze(['accumulating', 'analyzing', 'awaiting_manager', 'delivering']);

const ARCS = [
  arc('batch_ready', 'batch_ready', ['accumulating'], ELSE, 'analyzing', 'InboxBatchReady',
    (_t, f) => ({ messages: f.messages || [] })),
  arc('draft_ready', 'draft_ready', ['analyzing'], ELSE, 'awaiting_manager', 'DraftPrepared',
    (_t, f) => ({ draftText: f.draftText || '', intent: f.intent || 'reply', suggestedStage: f.suggestedStage || null })),
  arc('reject_draft', 'decide', ['awaiting_manager'], MANAGER_REJECTED, 'rejected', 'DraftRejected',
    (_t, f) => ({ reason: f.reason || 'отклонено менеджером' })),
  arc('manager_timeout', 'decide', ['awaiting_manager'], MANAGER_TIMED_OUT, 'expired', 'ApprovalTimedOut',
    () => ({ reason: 'менеджер не ответил в срок' })),
  arc('approve_draft', 'decide', ['awaiting_manager'], ELSE, 'delivering', 'DraftApproved',
    (t, f) => ({ finalText: f.finalText || t.draftText, approvedBy: f.approvedBy || 'manager' })),
  arc('queue_delivery', 'delivered', ['delivering'], CHANNEL_UNAVAILABLE, 'queued', 'DeliveryQueued',
    (_t, f) => ({ reason: f.reason || 'канал недоступен', queueId: f.queueId || null })),
  arc('mark_delivered', 'delivered', ['delivering'], ELSE, 'delivered', 'MessageDelivered',
    (_t, f) => ({ messageId: f.messageId || null })),
  arc('expire', 'expire', LIVE, ELSE, 'expired', 'TurnExpired', () => ({ reason: 'бюджет исчерпан' })),
  arc('withdraw', 'withdraw', LIVE, ELSE, 'withdrawn', 'TurnWithdrawn', () => ({ reason: 'снято оператором' })),
  arc('crash', 'crash', LIVE, ELSE, 'crashed', 'TurnCrashed', (_t, f) => ({ error: f.message })),
];

const AUTOMATON = derive(ARCS);

class DialogueTurn {
  constructor(id, fields) {
    Object.assign(this, {
      id,
      handle: fields.handle,
      chatId: fields.chatId || null,
      dealId: fields.dealId || null,
      incomingText: fields.text,
      messages: [fields.text],
      draftText: null,
      finalText: null,
      intent: null,
      suggestedStage: null,
      approvedBy: null,
      messageId: null,
      queueId: null,
      reason: null,
      error: null,
      state: BIRTH.to,
    });
  }
  can(input) { return (AUTOMATON.from[input] || []).includes(this.state); }
  isClosed() { return AUTOMATON.terminal.includes(this.state); }
  apply(input, facts = {}) {
    const next = choose(AUTOMATON, this.state, input, this, facts);
    if (!next) throw new Error(`DialogueTurn ${this.id}: вход «${input}» из состояния «${this.state}» не объявлен`);
    const from = this.state;
    Object.assign(this, next.body(this, facts), { state: next.to });
    return { arc: next.name, event: next.event, from, to: next.to };
  }
  explain() {
    const { id, handle, chatId, dealId, intent, draftText, finalText, messageId, queueId, state, reason, error } = this;
    return { id, handle, chatId, dealId, intent, draftText, finalText, messageId, queueId, state, reason, error };
  }
}

module.exports = {
  DialogueTurn, BIRTH, LIVE, ARCS, AUTOMATON,
  MANAGER_REJECTED, MANAGER_TIMED_OUT, CHANNEL_UNAVAILABLE,
};
