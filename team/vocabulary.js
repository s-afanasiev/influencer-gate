// team/vocabulary.js — словарь территории Team (менеджеры, роли и привязка Telegram)
const NAMESPACE = 'team';

const NODE_TYPES = Object.freeze({
  SCOPE: 'TeamScope',
  ROOT: 'Team',
  MEMBER: 'TeamMember',
});

const STATUSES = Object.freeze({
  accepting: 'idle',
  closed: 'completed',
  active: 'idle',
  disabled: 'cancelled',
});

const ROLES = Object.freeze(['manager', 'admin']);

module.exports = { NAMESPACE, NODE_TYPES, STATUSES, ROLES };
