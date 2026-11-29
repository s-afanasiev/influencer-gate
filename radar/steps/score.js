// radar/steps/score.js — шаг скоринга кандидата и передачи подходящего в Deals
const { NODE_TYPES } = require('../vocabulary');

function evaluateCandidate(candidate, policy) {
  const followers = Number(candidate.followers) || 0;
  const er = Number(candidate.er) || 0;
  const fakeScore = Number(candidate.fakeScore) || 0;
  if (followers < policy.minFollowers) return { qualified: false, score: 20, reason: `мало подписчиков (${followers} < ${policy.minFollowers})` };
  if (er < policy.minEr) return { qualified: false, score: 35, reason: `низкий ER (${er}% < ${policy.minEr}%)` };
  if (fakeScore > policy.maxFakeScore) return { qualified: false, score: 15, reason: `высокий риск накрутки (${fakeScore} > ${policy.maxFakeScore})` };
  const score = Math.min(100, Math.round(40 + Math.min(30, er * 6) + Math.min(30, Math.log10(Math.max(10, followers)) * 6) - fakeScore * 20));
  return { qualified: score >= policy.minScore, score, reason: score >= policy.minScore ? null : `итоговый скор ${score} < ${policy.minScore}` };
}

class ScoreCandidate {
  constructor({ policy, handoffDeal }) {
    Object.assign(this, { policy, handoffDeal });
  }
  async run(candidate, ctx) {
    const node = ctx.parentNode.child({ nodeType: NODE_TYPES.SCORE, title: `Оценка @${candidate.handle}` });
    node.start({ stage: 'evaluating', followers: candidate.followers, er: candidate.er });
    try {
      const verdict = evaluateCandidate(candidate, this.policy);
      if (!verdict.qualified) {
        node.complete({ stage: 'done', arc: 'low_quality', score: verdict.score, reason: verdict.reason });
        return { input: 'scored', facts: { qualified: false, score: verdict.score, reason: verdict.reason } };
      }
      let dealId = null;
      if (this.handoffDeal) {
        node.update({ stage: 'handoff', score: verdict.score });
        const handoff = await this.handoffDeal({
          handle: candidate.handle,
          source: 'radar',
          niche: candidate.niche || 'general',
          followers: candidate.followers,
          er: candidate.er,
          score: verdict.score,
        }, ctx);
        dealId = handoff?.dealId || null;
      }
      node.complete({ stage: 'done', arc: 'qualified', score: verdict.score, dealId });
      return { input: 'scored', facts: { qualified: true, score: verdict.score, dealId } };
    } catch (error) {
      node.fail(error, { stage: 'crashed' });
      throw error;
    }
  }
}

module.exports = { ScoreCandidate, evaluateCandidate };
