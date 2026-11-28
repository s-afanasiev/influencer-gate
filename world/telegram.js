// world/telegram.js — тонкий адаптер Telegram Bot / Business API (без внешних пакетов, Node 20+ fetch)
function telegramAdapter({ botToken, businessConnectionId = null, timeoutMs = 15000 }) {
  const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;

  return {
    async sendMessage({ handle, chatId, text }) {
      const target = chatId || handle;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const body = { chat_id: target, text };
        if (businessConnectionId) body.business_connection_id = businessConnectionId;
        const res = await fetch(endpoint, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          return { delivered: false, reason: data.description || `Telegram HTTP ${res.status}` };
        }
        return { delivered: true, messageId: String(data.result?.message_id || '') };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

module.exports = { telegramAdapter };
