// radar/vocabulary.js — словарь территории Radar (поиск и отбор инфлюенсеров)
const NAMESPACE = 'radar';

const NODE_TYPES = Object.freeze({
  SCOPE: 'RadarScope',
  ROOT: 'Radar',
  SCANNER: 'RadarScanner',
  SCAN_CYCLE: 'ScanCycle',
  POOL: 'EnrichPool',
  CANDIDATE: 'Candidate',
  ENRICH: 'EnrichProfile',
  SCORE: 'ScoreCandidate',
  HANDOFF: 'HandoffToDeals',
});

const STATUSES = Object.freeze({
  accepting: 'idle',
  closing: 'running',
  closed: 'completed',
  stopped: 'idle',
  running: 'running',
  free: 'idle',
  busy: 'running',
  discovered: 'running',
  enriching: 'running',
  scoring: 'running',
  handed_off: 'completed',
  disqualified: 'cancelled',
  expired: 'cancelled',
  withdrawn: 'cancelled',
  crashed: 'failed',
});

module.exports = { NAMESPACE, NODE_TYPES, STATUSES };
