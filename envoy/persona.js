// envoy/persona.js — сущность настроек персоны Envoy (контекст, запреты, шаблоны приветствий IG/TG, П49)
const { ELSE, arc, derive, choose } = require('../frame/arcs');

const BIRTH = Object.freeze({ to: 'configured', event: 'PersonaInitialized' });

const ARCS = [
  arc('update_persona', 'update', ['configured'], ELSE, 'configured', 'PersonaUpdated',
    (p, f) => ({
      context: f.context !== undefined ? String(f.context).trim() : p.context,
      prohibitions: f.prohibitions !== undefined ? String(f.prohibitions).trim() : p.prohibitions,
      instagramGreeting: f.instagramGreeting !== undefined ? String(f.instagramGreeting).trim() : p.instagramGreeting,
      telegramGreeting: f.telegramGreeting !== undefined ? String(f.telegramGreeting).trim() : p.telegramGreeting,
      version: p.version + 1,
    })),
];

const AUTOMATON = derive(ARCS);

class PersonaConfig {
  constructor(fields = {}) {
    Object.assign(this, {
      context: fields.context || 'Ты менеджер по работе с инфлюенсерами. Предлагай рекламную интеграцию вежливо и по делу.',
      prohibitions: fields.prohibitions || 'Не обещать предоплату без согласования. Не спорить о цене грубо. Не раскрывать внутренний бюджет.',
      instagramGreeting: fields.instagramGreeting || 'Привет, @{{handle}}! Нам очень нравится ваш блог. Хотим обсудить рекламную интеграцию — удобно продолжить в Telegram?',
      telegramGreeting: fields.telegramGreeting || 'Привет, @{{handle}}! Спасибо, что перешли в Telegram. Подскажите актуальный прайс и ближайшие свободные даты для интеграции?',
      version: Number.isFinite(fields.version) ? fields.version : 1,
      state: BIRTH.to,
    });
  }
  static fromSnapshot(snap = {}) {
    return new PersonaConfig(snap);
  }
  can(input) { return (AUTOMATON.from[input] || []).includes(this.state); }
  isClosed() { return false; }
  apply(input, facts = {}) {
    const next = choose(AUTOMATON, this.state, input, this, facts);
    if (!next) throw new Error(`PersonaConfig: вход «${input}» из состояния «${this.state}» не объявлен`);
    const from = this.state;
    Object.assign(this, next.body(this, facts), { state: next.to });
    return { arc: next.name, event: next.event, from, to: next.to };
  }
  snapshot() {
    const { context, prohibitions, instagramGreeting, telegramGreeting, version } = this;
    return { context, prohibitions, instagramGreeting, telegramGreeting, version };
  }
  explain() {
    const { context, prohibitions, instagramGreeting, telegramGreeting, version, state } = this;
    return { context, prohibitions, instagramGreeting, telegramGreeting, version, state };
  }
}

module.exports = { PersonaConfig, BIRTH, ARCS, AUTOMATON };
