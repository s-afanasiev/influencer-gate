// deals/policies.js — предметные политики территории Deals (П14)
const PAUSE_SIDES = Object.freeze({
  ours_price: 'ours',
  ours_budget: 'ours',
  theirs_vacation: 'theirs',
  theirs_busy: 'theirs',
});

const PauseReasons = Object.freeze({
  sideOf(kind) { return PAUSE_SIDES[kind] || 'unknown'; },
  isValid(kind) { return Object.hasOwn(PAUSE_SIDES, kind); },
});

const ChatStagePolicy = Object.freeze({
  check(deal, nextStage) {
    if (!deal.hasOpenIntegration()) return { allowed: false, reason: 'чат-статус меняется только при открытой интеграции' };
    if (deal.state !== 'working') return { allowed: false, reason: `сделка в состоянии «${deal.state}», а не working` };
    if (!nextStage) return { allowed: false, reason: 'не указан этап переписки' };
    return { allowed: true };
  },
});

module.exports = { PauseReasons, ChatStagePolicy, PAUSE_SIDES };
