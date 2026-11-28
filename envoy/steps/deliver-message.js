// envoy/steps/deliver-message.js — отправка одобренного сообщения в мессенджер или постановка в очередь
const { NODE_TYPES } = require('../vocabulary');

class DeliverMessage {
  constructor({ messenger, outboundQueue, notifyDealStage }) {
    Object.assign(this, { messenger, outboundQueue, notifyDealStage });
  }
  async run(turn, ctx) {
    const node = ctx.parentNode.child({ nodeType: NODE_TYPES.DELIVER, title: `Доставка @${turn.handle}` });
    node.start({ stage: 'sending', handle: turn.handle });
    try {
      const delivery = await this.messenger.sendMessage({
        handle: turn.handle,
        chatId: turn.chatId,
        text: turn.finalText,
        trace: ctx.trace,
      });
      if (ctx.signal.fired) {
        node.cancel({ stage: 'stopped', reason: ctx.signal.fired });
        return { input: ctx.signal.fired };
      }
      if (!delivery.delivered) {
        const queued = this.outboundQueue.enqueue({
          turnId: turn.id,
          handle: turn.handle,
          text: turn.finalText,
          reason: delivery.reason || 'канал недоступен',
        });
        node.cancel({ stage: 'queued', arc: 'channel_unavailable', queueId: queued.id, reason: queued.reason });
        return { input: 'delivered', facts: { channelDown: true, reason: queued.reason, queueId: queued.id } };
      }
      if (turn.dealId && turn.suggestedStage && this.notifyDealStage) {
        await this.notifyDealStage({ dealId: turn.dealId, chatStage: turn.suggestedStage }, ctx);
      }
      node.complete({ stage: 'done', arc: 'delivered', messageId: delivery.messageId });
      return { input: 'delivered', facts: { messageId: delivery.messageId } };
    } catch (error) {
      node.fail(error, { stage: 'crashed' });
      throw error;
    }
  }
}

module.exports = { DeliverMessage };
