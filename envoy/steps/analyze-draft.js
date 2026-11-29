// envoy/steps/analyze-draft.js — разбор входящей пачки и генерация черновика ответа через полномочие LLM
const { NODE_TYPES } = require('../vocabulary');

class AnalyzeDraft {
  constructor({ llm, getPersona = null }) {
    Object.assign(this, { llm, getPersona });
  }
  async run(turn, ctx) {
    const node = ctx.parentNode.child({ nodeType: NODE_TYPES.ANALYZE, title: `Черновик ответа @${turn.handle}` });
    node.start({ stage: 'analyzing', handle: turn.handle });
    try {
      const persona = this.getPersona ? this.getPersona() : null;
      const result = await this.llm.draftReply({
        handle: turn.handle,
        dealId: turn.dealId,
        messages: turn.messages,
        ...(persona ? { persona } : {}),
      });
      if (ctx.signal.fired) {
        node.cancel({ stage: 'stopped', reason: ctx.signal.fired });
        return { input: ctx.signal.fired };
      }
      node.complete({
        stage: 'done',
        arc: 'draft_ready',
        intent: result.intent,
        suggestedStage: result.suggestedStage || null,
      });
      return {
        input: 'draft_ready',
        facts: {
          draftText: result.draftText,
          intent: result.intent || 'reply',
          suggestedStage: result.suggestedStage || null,
        },
      };
    } catch (error) {
      node.fail(error, { stage: 'crashed' });
      throw error;
    }
  }
}

module.exports = { AnalyzeDraft };
