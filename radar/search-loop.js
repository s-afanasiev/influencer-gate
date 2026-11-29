// radar/search-loop.js — сущность циклического поиска SearchLoop и её объявленные дуги (П49)
const { ELSE, arc, derive, choose } = require('../frame/arcs');

const BIRTH = Object.freeze({ to: 'stopped', event: 'SearchLoopCreated' });

function parseList(raw) {
  if (Array.isArray(raw)) {
    return raw.map(s => String(s).trim()).filter(Boolean);
  }
  if (typeof raw !== 'string') return [];
  return raw
    .split(/[\n,;]+/)
    .map(s => s.trim())
    .filter(Boolean);
}

function normalizeHashtags(raw) {
  return parseList(raw).map(tag => (tag.startsWith('#') ? tag : `#${tag}`));
}

const configureBody = (loop, f) => {
  const hashtags = f.hashtags !== undefined ? normalizeHashtags(f.hashtags) : loop.hashtags;
  const keywords = f.keywords !== undefined ? parseList(f.keywords) : loop.keywords;
  const queueLen = hashtags.length + keywords.length;
  return {
    language: f.language !== undefined ? String(f.language).trim() : loop.language,
    countries: f.countries !== undefined ? String(f.countries).trim() : loop.countries,
    minFollowers: Number.isFinite(f.minFollowers) && f.minFollowers >= 0 ? Math.round(f.minFollowers) : loop.minFollowers,
    hashtags,
    keywords,
    intervalMinutes: Number.isFinite(f.intervalMinutes) && f.intervalMinutes >= 1 ? Math.round(f.intervalMinutes) : loop.intervalMinutes,
    cursor: queueLen > 0 ? loop.cursor % queueLen : 0,
  };
};

const ARCS = [
  arc('configure_stopped', 'configure', ['stopped'], ELSE, 'stopped', 'SearchConfigured', configureBody),
  arc('configure_running', 'configure', ['running'], ELSE, 'running', 'SearchConfigured', configureBody),
  arc('start', 'start', ['stopped'], ELSE, 'running', 'SearchStarted',
    () => ({ lastError: null })),
  arc('tick', 'tick', ['running'], ELSE, 'running', 'SearchCycleCompleted',
    (loop, f) => {
      const queue = loop.queue();
      const nextCursor = queue.length > 0 ? (loop.cursor + 1) % queue.length : 0;
      return {
        cyclesRun: loop.cyclesRun + 1,
        cursor: nextCursor,
        lastQuery: f.query ?? loop.lastQuery,
        lastFoundCount: Number.isFinite(f.foundCount) ? f.foundCount : 0,
        lastError: f.error ?? null,
        lastRunAt: f.ranAt ?? loop.lastRunAt,
        nextRunAt: f.nextRunAt ?? null,
      };
    }),
  arc('stop', 'stop', ['running'], ELSE, 'stopped', 'SearchStopped',
    () => ({ nextRunAt: null })),
];

const AUTOMATON = derive(ARCS);

class SearchLoop {
  constructor(fields = {}) {
    Object.assign(this, {
      id: fields.id || 'scanner',
      language: fields.language || '',
      countries: fields.countries || '',
      minFollowers: Number.isFinite(fields.minFollowers) ? fields.minFollowers : 5000,
      hashtags: normalizeHashtags(fields.hashtags || []),
      keywords: parseList(fields.keywords || []),
      intervalMinutes: Number.isFinite(fields.intervalMinutes) && fields.intervalMinutes >= 1 ? fields.intervalMinutes : 60,
      cursor: Number.isFinite(fields.cursor) && fields.cursor >= 0 ? fields.cursor : 0,
      cyclesRun: Number.isFinite(fields.cyclesRun) ? fields.cyclesRun : 0,
      lastQuery: fields.lastQuery || null,
      lastFoundCount: Number.isFinite(fields.lastFoundCount) ? fields.lastFoundCount : 0,
      lastError: fields.lastError || null,
      lastRunAt: fields.lastRunAt || null,
      nextRunAt: null,
      state: BIRTH.to,
    });
  }
  static fromSnapshot(snap = {}) {
    return new SearchLoop({
      ...snap,
      // После рестарта критерии и курсор восстанавливаются в остановленном состоянии
      state: BIRTH.to,
    });
  }
  queue() {
    return [
      ...this.hashtags.map(tag => ({ kind: 'hashtag', value: tag })),
      ...this.keywords.map(kw => ({ kind: 'keyword', value: kw })),
    ];
  }
  currentTarget() {
    const q = this.queue();
    if (!q.length) return null;
    return q[this.cursor % q.length];
  }
  can(input) { return (AUTOMATON.from[input] || []).includes(this.state); }
  isClosed() { return false; }
  apply(input, facts = {}) {
    const next = choose(AUTOMATON, this.state, input, this, facts);
    if (!next) throw new Error(`SearchLoop: вход «${input}» из состояния «${this.state}» не объявлен`);
    const from = this.state;
    Object.assign(this, next.body(this, facts), { state: next.to });
    return { arc: next.name, event: next.event, from, to: next.to };
  }
  snapshot() {
    const {
      id, language, countries, minFollowers, hashtags, keywords, intervalMinutes,
      cursor, cyclesRun, lastQuery, lastFoundCount, lastError, lastRunAt,
    } = this;
    return {
      id, language, countries, minFollowers,
      hashtags: [...hashtags],
      keywords: [...keywords],
      intervalMinutes, cursor, cyclesRun, lastQuery, lastFoundCount, lastError, lastRunAt,
    };
  }
  explain() {
    const nextTarget = this.currentTarget();
    return {
      state: this.state,
      language: this.language,
      countries: this.countries,
      minFollowers: this.minFollowers,
      hashtags: this.hashtags.join(', '),
      keywords: this.keywords.join(', '),
      hashtagList: [...this.hashtags],
      keywordList: [...this.keywords],
      intervalMinutes: this.intervalMinutes,
      cursor: this.cursor,
      nextQuery: nextTarget ? nextTarget.value : null,
      cyclesRun: this.cyclesRun,
      lastQuery: this.lastQuery,
      lastFoundCount: this.lastFoundCount,
      lastError: this.lastError,
      lastRunAt: this.lastRunAt,
      nextRunAt: this.nextRunAt,
    };
  }
}

module.exports = { SearchLoop, BIRTH, ARCS, AUTOMATON, parseList, normalizeHashtags };
