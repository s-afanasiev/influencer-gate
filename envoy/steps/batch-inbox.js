// envoy/steps/batch-inbox.js — накопитель входящих сообщений окном
const { sleepUnlessFired } = require('../../frame/signal');
const { NODE_TYPES } = require('../vocabulary');

class BatchInbox {
  constructor({ clock, batchMs }) {
    Object.assign(this, { clock, batchMs });
  }
  async run(turn, ctx) {
    const node = ctx.parentNode.child({ nodeType: NODE_TYPES.BATCH, title: `Окно входящих @${turn.handle}` });
    node.start({ stage: 'accumulating', handle: turn.handle });
    try {
      const stopped = await sleepUnlessFired(this.clock, this.batchMs, ctx.signal);
      if (stopped) {
        node.cancel({ stage: 'stopped', reason: stopped });
        return { input: stopped };
      }
      node.complete({ stage: 'done', arc: 'batch_ready', count: turn.messages.length });
      return { input: 'batch_ready', facts: { messages: [...turn.messages] } };
    } catch (error) {
      node.fail(error, { stage: 'crashed' });
      throw error;
    }
  }
}

module.exports = { BatchInbox };
