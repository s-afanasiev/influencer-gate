// team/member.js — сущность TeamMember и её объявленные дуги (П49)
const { ELSE, arc, derive, choose } = require('../frame/arcs');

const BIRTH = Object.freeze({ to: 'active', event: 'MemberRegistered' });

const ARCS = [
  arc('link_telegram', 'link_telegram', ['active'], ELSE, 'active', 'MemberTelegramLinked',
    (m, f) => ({ telegramId: f.telegramId ? String(f.telegramId).trim() : null, version: m.version + 1 })),
  arc('set_role', 'set_role', ['active'], ELSE, 'active', 'MemberRoleChanged',
    (m, f) => ({ role: f.role, version: m.version + 1 })),
];

const AUTOMATON = derive(ARCS);

class TeamMember {
  constructor(id, fields) {
    Object.assign(this, {
      id,
      email: String(fields.email || '').trim().toLowerCase(),
      name: String(fields.name || '').trim() || String(fields.email || '').split('@')[0] || 'manager',
      role: fields.role === 'admin' ? 'admin' : 'manager',
      telegramId: fields.telegramId ? String(fields.telegramId).trim() : null,
      passwordHash: fields.passwordHash || '',
      version: Number.isFinite(fields.version) ? fields.version : 1,
      state: BIRTH.to,
    });
  }
  static fromSnapshot(snap) {
    return new TeamMember(snap.id, snap);
  }
  can(input) { return (AUTOMATON.from[input] || []).includes(this.state); }
  isClosed() { return false; }
  apply(input, facts = {}) {
    const next = choose(AUTOMATON, this.state, input, this, facts);
    if (!next) throw new Error(`TeamMember ${this.id}: вход «${input}» из состояния «${this.state}» не объявлен`);
    const from = this.state;
    Object.assign(this, next.body(this, facts), { state: next.to });
    return { arc: next.name, event: next.event, from, to: next.to };
  }
  snapshot() {
    const { id, email, name, role, telegramId, passwordHash, version, state } = this;
    return { id, email, name, role, telegramId, passwordHash, version, state };
  }
  explain() {
    const { id, email, name, role, telegramId, version, state } = this;
    return { id, email, name, role, telegramId, version, state };
  }
}

module.exports = { TeamMember, BIRTH, ARCS, AUTOMATON };
