// world/llm.js — тонкий адаптер OpenAI-compatible Chat Completions (без внешних пакетов, Node 20+ fetch)
const fs = require('node:fs');

const DEFAULT_SYSTEM_PROMPT = [
  'Ты представитель бренда по работе с инфлюенсерами (Envoy).',
  'Отвечай кратко, вежливо и по делу. Верни JSON: {"intent":"reply|agreed|rejected","suggestedStage":"replied|negotiating|agreed","draftText":"..."}',
].join(' ');

function resolveSystemPrompt({ systemPrompt = null, systemPromptFile = null } = {}) {
  if (typeof systemPrompt === 'string' && systemPrompt.trim()) return systemPrompt.trim();
  if (typeof systemPromptFile === 'string' && systemPromptFile.trim()) {
    const content = fs.readFileSync(systemPromptFile.trim(), 'utf8').trim();
    if (content) return content;
  }
  return DEFAULT_SYSTEM_PROMPT;
}

function openAiCompatibleLlm({
  baseUrl,
  apiKey,
  model,
  systemPrompt = null,
  systemPromptFile = null,
  timeoutMs = 20000,
  fetchImpl = fetch,
}) {
  const endpoint = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const prompt = resolveSystemPrompt({ systemPrompt, systemPromptFile });

  return {
    systemPrompt: prompt,
    async draftReply({ handle, dealId, messages, persona = null }) {
      const parts = [prompt];
      if (persona?.context) parts.push(`Контекст: ${persona.context}`);
      if (persona?.prohibitions) parts.push(`Запреты: ${persona.prohibitions}`);
      const effectivePrompt = parts.join('\n\n');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.4,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: effectivePrompt },
              { role: 'user', content: JSON.stringify({ handle, dealId, messages }) },
            ],
          }),
        });
        if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
        const data = await res.json();
        const raw = data?.choices?.[0]?.message?.content || '{}';
        const parsed = JSON.parse(raw);
        return {
          intent: parsed.intent || 'reply',
          suggestedStage: parsed.suggestedStage || null,
          draftText: String(parsed.draftText || '').trim() || 'Спасибо за ответ! Уточним детали интеграции.',
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

module.exports = { DEFAULT_SYSTEM_PROMPT, resolveSystemPrompt, openAiCompatibleLlm };
