// deals/vocabulary.js — словарь территории Deals (карточки инфлюенсеров, сделки и артефакты)
const NAMESPACE = 'deals';

const NODE_TYPES = Object.freeze({
  SCOPE: 'DealsScope',
  ROOT: 'Deals',
  DEAL: 'Deal',
});

const STATUSES = Object.freeze({
  accepting: 'idle',
  closing: 'running',
  closed: 'completed',
  found: 'idle',
  working: 'running',
  paused: 'idle',
  hidden: 'idle',
  won: 'completed',
  rejected: 'cancelled',
  archived: 'cancelled',
});

const CHAT_STAGES = Object.freeze([
  'offer_sent',
  'replied',
  'negotiating',
  'agreed',
  'date_scheduled',
  'published',
  'followers_arrived',
  'silent',
]);
const PAUSE_KINDS = Object.freeze(['ours_price', 'ours_budget', 'theirs_vacation', 'theirs_busy']);
const FACT_KEYS = Object.freeze(['budget', 'date', 'format', 'publication_url']);
const CLOSE_OUTCOMES = Object.freeze(['won', 'rejected', 'archived']);

module.exports = { NAMESPACE, NODE_TYPES, STATUSES, CHAT_STAGES, PAUSE_KINDS, FACT_KEYS, CLOSE_OUTCOMES };
