// main.js — единственное место чтения process.env; запуск с настоящим миром
const { realClock, seededChance } = require('./world/real');
const { memoryStore } = require('./world/store-memory');
const { createAuthService, FULL_RIGHTS } = require('./world/auth');
const { createTelegramWebhook } = require('./world/telegram-webhook');
const { DECLARATION, assemble, boot, serve, shutdown } = require('./assembly');

function localFallbackWorld() {
  let msgSeq = 0;
  return {
    discoverySource: {
      async searchByHashtag(hashtag) {
        const tag = String(hashtag || '').replace(/^#+/, '').replace(/[^a-zA-Z0-9а-яА-Я_]/g, '').slice(0, 14) || 'topic';
        return [{ handle: `creator_${tag}_1` }, { handle: `creator_${tag}_2` }];
      },
      async searchByKeyword(keyword) {
        const kw = String(keyword || '').replace(/[^a-zA-Z0-9а-яА-Я_]/g, '').slice(0, 14) || 'kw';
        return [{ handle: `blogger_${kw}_1` }];
      },
      async fetchProfile(handle) {
        const clean = handle.toLowerCase();
        if (clean.includes('private') || clean.includes('404')) return { unreachable: true, reason: 'аккаунт закрыт или не найден' };
        return { followers: 28000, er: 4.8, fakeScore: 0.12 };
      },
    },
    llm: {
      async draftReply({ handle, messages }) {
        const last = messages[messages.length - 1] || '';
        const agreed = /соглас|давай|ок|готов/i.test(last);
        return {
          intent: agreed ? 'agreed' : 'reply',
          suggestedStage: agreed ? 'agreed' : 'negotiating',
          draftText: `Привет, @${handle}! Спасибо за ответ по интеграции. Давайте уточним формат и дату публикации.`,
        };
      },
    },
    messenger: {
      async sendMessage({ handle }) {
        return { delivered: true, messageId: `local-${++msgSeq}-${handle}` };
      },
    },
  };
}

function buildWorldFromEnv(seed) {
  const fallback = localFallbackWorld();
  let store = memoryStore();
  if (process.env.DATABASE_URL) {
    const { pgStore } = require('./world/store-pg');
    store = pgStore({ connectionString: process.env.DATABASE_URL });
  }
  let llm = fallback.llm;
  if (process.env.LLM_API_KEY) {
    const { openAiCompatibleLlm } = require('./world/llm');
    llm = openAiCompatibleLlm({
      baseUrl: process.env.LLM_BASE_URL || 'https://api.openai.com/v1',
      apiKey: process.env.LLM_API_KEY,
      model: process.env.LLM_MODEL || 'gpt-4o-mini',
      systemPrompt: process.env.LLM_SYSTEM_PROMPT || null,
      systemPromptFile: process.env.LLM_SYSTEM_PROMPT_FILE || null,
    });
  }
  let messenger = fallback.messenger;
  if (process.env.TELEGRAM_BOT_TOKEN) {
    const { telegramAdapter } = require('./world/telegram');
    messenger = telegramAdapter({
      botToken: process.env.TELEGRAM_BOT_TOKEN,
      businessConnectionId: process.env.TELEGRAM_BUSINESS_CONNECTION_ID || null,
    });
  }
  let discoverySource = fallback.discoverySource;
  if (process.env.HIKERAPI_KEY) {
    const { hikerApiSource } = require('./world/discovery-source');
    discoverySource = hikerApiSource({
      apiKey: process.env.HIKERAPI_KEY,
      baseUrl: process.env.HIKERAPI_BASE_URL || 'https://api.hikerapi.com',
    });
  }
  const tokens = process.env.OPERATOR_TOKEN
    ? { [process.env.OPERATOR_TOKEN]: { name: 'operator', rights: FULL_RIGHTS } }
    : {};

  return {
    clock: realClock(),
    chance: seededChance(seed),
    store,
    llm,
    messenger,
    discoverySource,
    telegramWebhook: createTelegramWebhook({ secret: process.env.TELEGRAM_WEBHOOK_SECRET || null }),
    log: console,
    adminEmail: process.env.ADMIN_EMAIL || null,
    createAuth: opts => createAuthService({ ...opts, tokens }),
  };
}

async function main() {
  const seed = Number(process.env.SEED) || Date.now();
  const declaration = {
    ...DECLARATION,
    port: Number(process.env.PORT) || DECLARATION.port,
    host: process.env.HOST || DECLARATION.host,
  };
  const world = buildWorldFromEnv(seed);
  const system = await serve(boot(assemble(world, declaration)));
  console.log(`Influencer Gate открыт: ${system.webServer.address()} (seed ${seed})`);

  const stop = async () => {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    process.on('SIGINT', () => process.exit(130));
    await shutdown(system);
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (require.main === module) main().catch(err => { console.error(err); process.exit(1); });
module.exports = { main, buildWorldFromEnv };
