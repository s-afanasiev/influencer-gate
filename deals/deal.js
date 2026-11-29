// deals/deal.js — сущность Deal и её объявленные дуги (П49)
const { ELSE, arc, derive, choose } = require('../frame/arcs');
const { PauseReasons } = require('./policies');

const BIRTH = Object.freeze({ to: 'found', event: 'DealRegistered' });

const CLOSE_WON = Object.freeze({
  name: 'outcome_won',
  holds: (_deal, facts) => facts.outcome === 'won',
});

const CLOSE_REJECTED = Object.freeze({
  name: 'outcome_rejected',
  holds: (_deal, facts) => facts.outcome === 'rejected',
});

const LIVE = Object.freeze(['found', 'working', 'paused']);

const ARCS = [
  arc('take', 'take', ['found'], ELSE, 'working', 'DealTaken',
    (d, f) => ({
      manager: f.manager,
      integrationSeq: d.integrationSeq + 1,
      chatStage: f.chatStage || 'offer_sent',
      takenAt: f.at || d.takenAt || null,
      offerSentAt: (f.chatStage || 'offer_sent') === 'offer_sent' ? (f.at || d.offerSentAt || null) : d.offerSentAt,
      version: d.version + 1,
    })),
  arc('hide', 'hide', ['found'], ELSE, 'hidden', 'DealHidden',
    (d, f) => ({ closeNote: f.note || '', version: d.version + 1 })),
  arc('unhide', 'unhide', ['hidden'], ELSE, 'found', 'DealUnhidden',
    d => ({ closeNote: null, version: d.version + 1 })),
  arc('advance_stage', 'advance', ['working'], ELSE, 'working', 'DealStageUpdated',
    (d, f) => ({
      chatStage: f.chatStage,
      offerSentAt: f.chatStage === 'offer_sent' ? (f.at || d.offerSentAt || null) : d.offerSentAt,
      version: d.version + 1,
    })),
  arc('record_fact', 'record_fact', ['working'], ELSE, 'working', 'DealFactRecorded',
    (d, f) => ({
      facts: { ...d.facts, [f.factKey]: f.factValue },
      estimatedCost: f.factKey === 'budget' ? f.factValue : d.estimatedCost,
      version: d.version + 1,
    })),
  arc('pause', 'pause', ['working'], ELSE, 'paused', 'DealPaused',
    (d, f) => ({
      pauseKind: f.pauseKind,
      pauseSide: PauseReasons.sideOf(f.pauseKind),
      pauseReason: f.pauseReason || '',
      version: d.version + 1,
    })),
  arc('resume', 'resume', ['paused'], ELSE, 'working', 'DealResumed',
    d => ({ pauseKind: null, pauseSide: null, pauseReason: null, version: d.version + 1 })),
  arc('close_won', 'close', ['working', 'paused'], CLOSE_WON, 'won', 'DealWon',
    (d, f) => ({ closeNote: f.note || '', version: d.version + 1 })),
  arc('close_rejected', 'close', LIVE, CLOSE_REJECTED, 'rejected', 'DealRejected',
    (d, f) => ({ closeNote: f.note || '', version: d.version + 1 })),
  arc('archive', 'close', LIVE, ELSE, 'archived', 'DealArchived',
    (d, f) => ({ closeNote: f.note || '', version: d.version + 1 })),
];

const AUTOMATON = derive(ARCS);

class Deal {
  constructor(id, fields) {
    Object.assign(this, {
      id,
      handle: fields.handle,
      chatId: fields.chatId ?? null,
      source: fields.source || 'radar',
      niche: fields.niche || 'general',
      estimatedCost: fields.estimatedCost ?? null,
      followers: fields.followers ?? null,
      er: fields.er ?? null,
      score: fields.score ?? null,
      manager: null,
      takenAt: null,
      offerSentAt: null,
      integrationSeq: 0,
      chatStage: null,
      facts: {},
      pauseKind: null,
      pauseSide: null,
      pauseReason: null,
      closeNote: null,
      version: 1,
      state: BIRTH.to,
    });
  }
  static fromSnapshot(snap) {
    const deal = new Deal(snap.id, {
      handle: snap.handle,
      chatId: snap.chatId ?? null,
      source: snap.source || 'radar',
      niche: snap.niche || 'general',
      estimatedCost: snap.estimatedCost ?? null,
      followers: snap.followers ?? null,
      er: snap.er ?? null,
      score: snap.score ?? null,
    });
    Object.assign(deal, {
      manager: snap.manager ?? null,
      takenAt: snap.takenAt ?? null,
      offerSentAt: snap.offerSentAt ?? null,
      integrationSeq: Number.isFinite(snap.integrationSeq) ? snap.integrationSeq : 0,
      chatStage: snap.chatStage ?? null,
      facts: snap.facts && typeof snap.facts === 'object' ? { ...snap.facts } : {},
      pauseKind: snap.pauseKind ?? null,
      pauseSide: snap.pauseSide ?? null,
      pauseReason: snap.pauseReason ?? null,
      closeNote: snap.closeNote ?? null,
      version: Number.isFinite(snap.version) ? snap.version : 1,
      state: snap.state || BIRTH.to,
    });
    return deal;
  }
  can(input) { return (AUTOMATON.from[input] || []).includes(this.state); }
  isClosed() { return AUTOMATON.terminal.includes(this.state); }
  hasOpenIntegration() { return this.integrationSeq > 0 && !this.isClosed(); }
  linkChat(chatId) {
    this.chatId = String(chatId).trim();
    return this.chatId;
  }
  apply(input, facts = {}) {
    const next = choose(AUTOMATON, this.state, input, this, facts);
    if (!next) throw new Error(`Deal ${this.id}: вход «${input}» из состояния «${this.state}» не объявлен`);
    const from = this.state;
    Object.assign(this, next.body(this, facts), { state: next.to });
    return { arc: next.name, event: next.event, from, to: next.to };
  }
  snapshot() {
    const {
      id, handle, chatId, source, niche, estimatedCost, followers, er, score,
      manager, takenAt, offerSentAt, integrationSeq, chatStage, facts,
      pauseKind, pauseSide, pauseReason, closeNote, version, state,
    } = this;
    return {
      id, handle, chatId, source, niche, estimatedCost, followers, er, score,
      manager, takenAt, offerSentAt, integrationSeq, chatStage, facts: { ...facts },
      pauseKind, pauseSide, pauseReason, closeNote, version, state,
    };
  }
  explain() {
    const {
      id, handle, chatId, source, niche, estimatedCost, followers, er, score,
      manager, takenAt, offerSentAt, integrationSeq, chatStage, facts,
      pauseKind, pauseSide, pauseReason, closeNote, version, state,
    } = this;
    return {
      id, handle, chatId, source, niche, estimatedCost, followers, er, score,
      manager, takenAt, offerSentAt, integrationSeq, chatStage,
      factsCount: Object.keys(facts).length, pauseKind, pauseSide, pauseReason, closeNote, version, state,
    };
  }
}

module.exports = { Deal, BIRTH, LIVE, ARCS, AUTOMATON, CLOSE_WON, CLOSE_REJECTED };
