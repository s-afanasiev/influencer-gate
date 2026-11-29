// envoy/vocabulary.js — словарь территории Envoy (персона-переговорщик в мессенджере)
const NAMESPACE = 'envoy';

const NODE_TYPES = Object.freeze({
  SCOPE: 'EnvoyScope',
  ROOT: 'Envoy',
  PERSONA: 'EnvoyPersona',
  QUEUE: 'OutboundQueue',
  TURN: 'DialogueTurn',
  BATCH: 'BatchInbox',
  ANALYZE: 'AnalyzeDraft',
  APPROVAL: 'AwaitManager',
  DELIVER: 'DeliverMessage',
});

const STATUSES = Object.freeze({
  accepting: 'idle',
  closing: 'running',
  closed: 'completed',
  configured: 'idle',
  empty: 'idle',
  pending: 'running',
  accumulating: 'running',
  analyzing: 'running',
  awaiting_manager: 'running',
  delivering: 'running',
  delivered: 'completed',
  queued: 'cancelled',
  rejected: 'cancelled',
  expired: 'cancelled',
  withdrawn: 'cancelled',
  crashed: 'failed',
});

module.exports = { NAMESPACE, NODE_TYPES, STATUSES };
