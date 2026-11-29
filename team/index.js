// team/index.js — корень территории Team (аккаунты менеджеров, привязка Telegram ID, роли админов)
const { ActionSpec, denied } = require('../frame/action-spec');
const { TeamMember } = require('./member');
const { NODE_TYPES, ROLES } = require('./vocabulary');

class Team {
  constructor({ store = null, adminEmail = null } = {}) {
    Object.assign(this, {
      store,
      adminEmail: adminEmail ? String(adminEmail).trim().toLowerCase() : null,
      node: null,
      seq: 0,
      closed: false,
      members: new Map(),
      nodes: new Map(),
    });
  }
  open(ctx) {
    this.node = ctx.parentNode.child({ nodeType: NODE_TYPES.ROOT, kind: 'entity', title: 'Team — менеджеры и роли' });
    this._tell();
    return this;
  }
  async restore() {
    if (!this.store || typeof this.store.listUsers !== 'function') return { restored: 0 };
    const rows = await this.store.listUsers();
    let restored = 0;
    for (const row of rows) {
      if (!row || typeof row.id !== 'string') continue;
      const match = /^U-(\d+)$/.exec(row.id);
      if (match) this.seq = Math.max(this.seq, Number(match[1]));
      if (this.members.has(row.id)) continue;
      const member = TeamMember.fromSnapshot(row);
      this.members.set(member.id, member);
      const node = this.node.child({ nodeType: NODE_TYPES.MEMBER, kind: 'entity', title: `${member.name} (${member.email})` });
      this.nodes.set(member.id, node);
      this._syncMember(member);
      restored += 1;
    }
    this._tell();
    return { restored };
  }
  actions() {
    return [
      new ActionSpec({
        name: 'Team.linkMyTelegram',
        title: 'Сохранить Telegram ID',
        permission: 'team.self',
        input: {
          telegramId: { required: true, maxLength: 40, label: 'Telegram ID (числовой chat_id)' },
        },
        output: ['TelegramLinked', 'Denied'],
        run: (input, ctx) => this._linkMyTelegram(input, ctx),
      }),
      new ActionSpec({
        name: 'Team.setRole',
        title: 'Изменить роль',
        permission: 'team.admin',
        input: {
          id: { required: true, maxLength: 20, fromNode: true },
          version: { type: 'number', fromNode: true },
          role: { required: true, oneOf: ROLES, label: 'Роль' },
        },
        output: ['RoleUpdated', 'Denied'],
        run: input => this._setRole(input),
      }),
      new ActionSpec({
        name: 'Team.findByName',
        kind: 'query',
        title: 'Найти менеджера',
        permission: 'team.read',
        input: { name: { required: true, maxLength: 80, label: 'Имя или email' } },
        output: ['Member', 'NotFound'],
        run: input => this._findByName(input),
      }),
    ];
  }
  explain() {
    const all = [...this.members.values()];
    return {
      accepting: !this.closed,
      total: all.length,
      admins: all.filter(m => m.role === 'admin').length,
    };
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this._tell();
  }

  // Программные методы для auth-адаптера (world/auth.js через assembly.js)
  findByEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    return [...this.members.values()].find(m => m.email === clean) || null;
  }

  async registerAccount({ email, name, passwordHash }) {
    if (this.closed) return { ok: false, reason: 'регистрация закрыта' };
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) return { ok: false, reason: 'некорректный email' };
    if (this.findByEmail(cleanEmail)) return { ok: false, reason: 'пользователь с таким email уже существует' };
    const isFirst = this.members.size === 0;
    const isAdminEmail = this.adminEmail && cleanEmail === this.adminEmail;
    const role = isFirst || isAdminEmail ? 'admin' : 'manager';
    const id = `U-${++this.seq}`;
    const member = new TeamMember(id, { email: cleanEmail, name, role, passwordHash });
    this.members.set(id, member);
    const node = this.node.child({ nodeType: NODE_TYPES.MEMBER, kind: 'entity', title: `${member.name} (${member.email})` });
    this.nodes.set(id, node);
    this._syncMember(member);
    if (this.store?.saveUser) await this.store.saveUser(member.snapshot());
    this._tell();
    return { ok: true, member: member.explain() };
  }

  async _linkMyTelegram({ telegramId }, ctx) {
    if (this.closed) return denied('территория Team закрыта');
    const email = ctx?.actor?.email;
    if (!email) return denied('войдите по email, чтобы привязать Telegram ID');
    const member = this.findByEmail(email);
    if (!member) return denied('аккаунт не найден');
    const step = member.apply('link_telegram', { telegramId });
    this._syncMember(member, step);
    if (this.store?.saveUser) await this.store.saveUser(member.snapshot());
    return { kind: 'TelegramLinked', id: member.id, telegramId: member.telegramId, version: member.version };
  }

  async _setRole({ id, version, role }) {
    if (this.closed) return denied('территория Team закрыта');
    const member = this.members.get(id);
    if (!member) return denied(`пользователь ${id} не найден`);
    if (version !== undefined && version !== member.version) {
      return denied(`устаревшая версия: пришла ${version}, текущая ${member.version}`);
    }
    const step = member.apply('set_role', { role });
    this._syncMember(member, step);
    if (this.store?.saveUser) await this.store.saveUser(member.snapshot());
    this._tell();
    return { kind: 'RoleUpdated', id: member.id, role: member.role, version: member.version };
  }

  _findByName({ name }) {
    const clean = String(name || '').trim().toLowerCase();
    const found = [...this.members.values()].find(
      m => m.name.toLowerCase() === clean || m.email === clean,
    );
    return found ? { kind: 'Member', member: found.explain() } : { kind: 'NotFound' };
  }

  _syncMember(member, step = null) {
    const node = this.nodes.get(member.id);
    if (!node) return;
    node.syncState({
      ...member.explain(),
      arc: step?.arc ?? null,
      doors: !this.closed ? ['Team.setRole', 'Team.linkMyTelegram'] : [],
    });
  }

  _tell() {
    this.node.syncState({
      state: this.closed ? 'closed' : 'accepting',
      doors: !this.closed ? ['Team.linkMyTelegram'] : [],
      ...this.explain(),
    });
  }
}

module.exports = { Team };
