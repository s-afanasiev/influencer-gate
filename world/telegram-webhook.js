// world/telegram-webhook.js — приём Telegram-вебхуков: подпись, дедупликация update_id, разбор business/ordinary message
const crypto = require('node:crypto');

class UpdateDeduper {
  constructor({ maxSize = 2000 } = {}) {
    Object.assign(this, { maxSize, seen: new Set() });
  }
  isDuplicate(updateId) {
    if (updateId === undefined || updateId === null) return false;
    if (this.seen.has(updateId)) return true;
    this.seen.add(updateId);
    while (this.seen.size > this.maxSize) this.seen.delete(this.seen.values().next().value);
    return false;
  }
}

function verifySecret(headers, expectedSecret) {
  if (!expectedSecret) return true;
  const actual = String(headers?.['x-telegram-bot-api-secret-token'] || '');
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(String(expectedSecret), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractTelegramMessage(update) {
  if (!update || typeof update !== 'object') return null;
  const msg = update.business_message || update.message;
  if (!msg || typeof msg !== 'object') return null;
  if (msg.from?.is_bot) return { ignored: 'bot_sender' };
  const text = typeof msg.text === 'string' ? msg.text.trim() : (typeof msg.caption === 'string' ? msg.caption.trim() : '');
  if (!text) return { ignored: 'no_text' };
  const handle = msg.from?.username || `tg_${msg.from?.id || msg.chat?.id || 'unknown'}`;
  return {
    updateId: update.update_id ?? null,
    handle,
    text,
    chatId: msg.chat?.id ?? null,
    isBusiness: Boolean(update.business_message),
  };
}

function createTelegramWebhook({ secret = null, deduper = new UpdateDeduper(), path = '/webhook/telegram' } = {}) {
  return {
    path,
    bind(onMessage) {
      return async (raw, headers) => {
        if (!verifySecret(headers, secret)) {
          return { status: 403, body: { ok: false, code: 'forbidden', detail: { reason: 'invalid_webhook_secret' } } };
        }
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          return { status: 400, body: { ok: false, code: 'bad_input', detail: { errors: ['ожидается JSON-объект update'] } } };
        }
        if (deduper.isDuplicate(raw.update_id)) {
          return { status: 200, body: { ok: true, ignored: 'duplicate_update', updateId: raw.update_id } };
        }
        const parsed = extractTelegramMessage(raw);
        if (!parsed) return { status: 200, body: { ok: true, ignored: 'unsupported_update' } };
        if (parsed.ignored) return { status: 200, body: { ok: true, ignored: parsed.ignored } };
        const envelope = await onMessage(parsed);
        return { status: envelope.ok ? 200 : 409, body: envelope };
      };
    },
  };
}

module.exports = { UpdateDeduper, verifySecret, extractTelegramMessage, createTelegramWebhook };
