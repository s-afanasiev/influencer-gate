// radar/candidate.js — сущность Candidate и её объявленные дуги (П49)
const { ELSE, arc, derive, choose } = require('../frame/arcs');

const BIRTH = Object.freeze({ to: 'discovered', event: 'CandidateDiscovered' });

const PROFILE_UNREACHABLE = Object.freeze({
  name: 'profile_unreachable',
  holds: (_candidate, facts) => facts.unreachable === true,
});

const LOW_QUALITY = Object.freeze({
  name: 'low_quality',
  holds: (_candidate, facts) => facts.qualified === false,
});

const LIVE = Object.freeze(['discovered', 'enriching', 'scoring']);

const ARCS = [
  arc('start_enrich', 'enrich', ['discovered'], ELSE, 'enriching', 'CandidateEnrichStarted'),
  arc('enrich_unreachable', 'enriched', ['enriching'], PROFILE_UNREACHABLE, 'disqualified', 'CandidateDisqualified',
    (_c, f) => ({ reason: f.reason || 'профиль недоступен' })),
  arc('enrich_ok', 'enriched', ['enriching'], ELSE, 'scoring', 'CandidateEnriched',
    (_c, f) => ({ followers: f.followers ?? null, er: f.er ?? null, fakeScore: f.fakeScore ?? 0 })),
  arc('reject_quality', 'scored', ['scoring'], LOW_QUALITY, 'disqualified', 'CandidateDisqualified',
    (_c, f) => ({ score: f.score ?? 0, reason: f.reason || 'не прошёл критерии отбора' })),
  arc('qualify', 'scored', ['scoring'], ELSE, 'handed_off', 'CandidateHandedOff',
    (_c, f) => ({ score: f.score ?? 0, dealId: f.dealId || null })),
  arc('expire', 'expire', LIVE, ELSE, 'expired', 'CandidateExpired', () => ({ reason: 'бюджет исчерпан' })),
  arc('withdraw', 'withdraw', LIVE, ELSE, 'withdrawn', 'CandidateWithdrawn', () => ({ reason: 'снят оператором' })),
  arc('crash', 'crash', LIVE, ELSE, 'crashed', 'CandidateCrashed', (_c, f) => ({ error: f.message })),
];

const AUTOMATON = derive(ARCS);

class Candidate {
  constructor(id, fields) {
    Object.assign(this, {
      id,
      handle: fields.handle,
      source: fields.source || 'search',
      niche: fields.niche || 'general',
      followers: null,
      er: null,
      fakeScore: null,
      score: null,
      dealId: null,
      reason: null,
      error: null,
      state: BIRTH.to,
    });
  }
  can(input) { return (AUTOMATON.from[input] || []).includes(this.state); }
  isClosed() { return AUTOMATON.terminal.includes(this.state); }
  apply(input, facts = {}) {
    const next = choose(AUTOMATON, this.state, input, this, facts);
    if (!next) throw new Error(`Candidate ${this.id}: вход «${input}» из состояния «${this.state}» не объявлен`);
    const from = this.state;
    Object.assign(this, next.body(this, facts), { state: next.to });
    return { arc: next.name, event: next.event, from, to: next.to };
  }
  explain() {
    const { id, handle, source, niche, followers, er, score, dealId, state, reason, error } = this;
    return { id, handle, source, niche, followers, er, score, dealId, state, reason, error };
  }
}

module.exports = { Candidate, BIRTH, LIVE, ARCS, AUTOMATON, PROFILE_UNREACHABLE, LOW_QUALITY };
