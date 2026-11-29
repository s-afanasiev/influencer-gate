// envoy/steps/await-manager.js — ожидание решения менеджера через AnswerDesk с бюджетом
const { NODE_TYPES } = require('../vocabulary');

class AwaitManager {
  constructor({ desk, clock, approvalWaitMs, notifyManager = null }) {
    Object.assign(this, { desk, clock, approvalWaitMs, notifyManager });
  }
  async run(turn, ctx) {
    const node = ctx.parentNode.child({ nodeType: NODE_TYPES.APPROVAL, title: `Согласование @${turn.handle}` });
    node.start({ stage: 'waiting_manager', draftPreview: (turn.draftText || '').slice(0, 120) });
    try {
      if (this.notifyManager) {
        await this.notifyManager({
          turnId: turn.id,
          handle: turn.handle,
          dealId: turn.dealId,
          draftText: turn.draftText,
        }, ctx).catch(() => {});
      }
      const outcome = await this.desk.ask(turn.id, {
        clock: this.clock,
        waitMs: this.approvalWaitMs,
        signal: ctx.signal,
      });
      if (outcome.stopped) {
        node.cancel({ stage: 'stopped', reason: outcome.stopped });
        return { input: outcome.stopped };
      }
      if (outcome.timedOut) {
        node.cancel({ stage: 'timed_out', reason: 'менеджер не ответил в срок' });
        return { input: 'decide', facts: { timedOut: true } };
      }
      const { decision, finalText, reason, approvedBy } = outcome.answer;
      if (decision === 'reject') {
        node.cancel({ stage: 'rejected', arc: 'manager_rejected', reason: reason || 'отклонено менеджером' });
        return { input: 'decide', facts: { decision: 'reject', reason } };
      }
      node.complete({ stage: 'approved', arc: 'manager_approved', approvedBy: approvedBy || 'manager' });
      return { input: 'decide', facts: { decision: 'approve', finalText, approvedBy } };
    } catch (error) {
      node.fail(error, { stage: 'crashed' });
      throw error;
    }
  }
}

module.exports = { AwaitManager };
