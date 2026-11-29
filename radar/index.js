// radar/index.js — корень территории Radar (поиск, обогащение и отбор инфлюенсеров)
//
// Рассказ территории (П31):
// Radar ведёт циклический поиск блогеров по очереди хештегов и ключевых слов (SearchLoop),
// принимает кандидатов из поиска или вручную, ставит их в очередь обогащения
// (ограниченную пулом слотов внешнего API), оценивает по метрикам (подписчики, ER,
// анти-фрод) и передаёт подходящих в территорию Deals через суженное полномочие.
// Кандидат, не прошедший порог или недоступный в соцсети, штатно дисквалифицируется.

const { ActionSpec, denied } = require('../frame/action-spec');
const { makeSignal, sleepUnlessFired } = require('../frame/signal');
const { Candidate } = require('./candidate');
const { SearchLoop } = require('./search-loop');
const { NODE_TYPES } = require('./vocabulary');

const HUMAN_INPUTS = ['withdraw'];

function scannerDoors(loop, closed) {
  if (closed) return [];
  const doors = ['Radar.configureSearch'];
  if (loop.can('start')) doors.push('Radar.startSearch');
  if (loop.can('stop')) doors.push('Radar.stopSearch');
  return doors;
}

class ProcessCandidate {
  constructor({ stages }) { this.stages = stages; }
  async run(input, ctx) {
    const candidate = new Candidate(input.id, input);
    const node = ctx.parentNode.child({
      nodeType: NODE_TYPES.CANDIDATE,
      kind: 'entity',
      title: `${candidate.id} @${candidate.handle}`,
    });
    const tell = step => node.syncState({
      ...candidate.explain(),
      arc: step?.arc ?? null,
      trace: ctx.trace,
      doors: HUMAN_INPUTS.filter(inp => candidate.can(inp)).map(inp => `Radar.${inp}`),
    });
    tell();
    try {
      while (!candidate.isClosed()) {
        const fact = ctx.signal.fired
          ? { input: ctx.signal.fired }
          : await this.stages[candidate.state].run(candidate, { ...ctx, parentNode: node });
        tell(candidate.apply(fact.input, fact.facts));
      }
      return {
        ok: candidate.state === 'handed_off',
        code: candidate.state,
        detail: candidate.reason ?? candidate.error ?? candidate.dealId ?? null,
        score: candidate.score,
        dealId: candidate.dealId,
      };
    } catch (error) {
      if (!candidate.isClosed()) tell(candidate.apply('crash', { message: error.message }));
      throw error;
    }
  }
}

class Radar {
  constructor({
    processCandidate,
    resources = [],
    discoverySource = null,
    store = null,
    policy = null,
    clock,
    budgetMs,
    keep,
    maxPerCycle = 10,
    searchDefaults = null,
  }) {
    Object.assign(this, {
      processCandidate, resources, discoverySource, store, policy, clock, budgetMs, keep, maxPerCycle,
      node: null, scannerNode: null, seq: 0, closed: false, drained: false,
      inFlight: new Set(), live: new Map(), outcomes: new Map(),
      seenHandles: new Set(),
      searchLoop: new SearchLoop({
        minFollowers: policy?.minFollowers ?? 5000,
        ...(searchDefaults || {}),
      }),
      loopSignal: null,
      loopRun: null,
    });
  }
  open(ctx) {
    this.node = ctx.parentNode.child({ nodeType: NODE_TYPES.ROOT, kind: 'entity', title: 'Radar — поиск кандидатов' });
    this._tell();
    this.scannerNode = this.node.child({ nodeType: NODE_TYPES.SCANNER, kind: 'entity', title: 'Циклический поиск (HikerAPI)' });
    this._tellScanner();
    this.resources.forEach(resource => resource.open({ parentNode: this.node }));
    return this;
  }
  async restore() {
    if (!this.store || typeof this.store.getSetting !== 'function') return { restored: false };
    const saved = await this.store.getSetting('radar.search');
    if (!saved) return { restored: false };
    this.searchLoop = SearchLoop.fromSnapshot(saved);
    if (this.policy && Number.isFinite(this.searchLoop.minFollowers)) {
      this.policy.minFollowers = this.searchLoop.minFollowers;
    }
    this._tellScanner();
    return { restored: true };
  }
  actions() {
    const id = { id: { required: true, maxLength: 20, label: 'ID кандидата' } };
    return [
      new ActionSpec({
        name: 'Radar.configureSearch',
        title: 'Сохранить критерии поиска',
        permission: 'radar.write',
        input: {
          language: { maxLength: 40, label: 'Язык (ru, en…)' },
          countries: { maxLength: 120, label: 'Страны (через запятую)' },
          minFollowers: { type: 'number', label: 'Мин. подписчиков' },
          hashtags: { maxLength: 500, label: 'Хештеги (#строительство, #ремонт)' },
          keywords: { maxLength: 500, label: 'Ключевые слова' },
          intervalMinutes: { type: 'number', label: 'Интервал (мин.)' },
        },
        output: ['SearchConfigured', 'Denied'],
        run: input => this._configureSearch(input),
      }),
      new ActionSpec({
        name: 'Radar.startSearch',
        title: 'Старт поиска',
        permission: 'radar.write',
        input: {},
        output: ['SearchStarted', 'Denied'],
        run: (_input, ctx) => this._startSearch(ctx),
      }),
      new ActionSpec({
        name: 'Radar.stopSearch',
        title: 'Стоп',
        permission: 'radar.write',
        input: {},
        output: ['SearchStopped', 'Denied'],
        run: () => this._stopSearch(),
      }),
      new ActionSpec({
        name: 'Radar.submit',
        title: 'Добавить кандидата',
        permission: 'radar.write',
        input: {
          handle: { required: true, maxLength: 60, label: 'Ник (@handle)' },
          niche: { maxLength: 40, label: 'Ниша' },
          source: { oneOf: ['search', 'hashtag', 'manual'], label: 'Источник' },
        },
        output: ['Submitted', 'Denied'],
        run: (input, ctx) => this._submit(input, ctx),
      }),
      new ActionSpec({
        name: 'Radar.withdraw',
        title: 'Снять кандидата',
        permission: 'radar.write',
        input: id,
        output: ['WithdrawTaken', 'Denied'],
        run: input => this._withdraw(input),
      }),
      new ActionSpec({
        name: 'Radar.outcome',
        kind: 'query',
        title: 'Итог кандидата',
        permission: 'radar.read',
        input: id,
        output: ['Outcome', 'Pending', 'NotFound'],
        run: input => this._outcome(input),
      }),
    ];
  }
  explain() {
    return {
      accepting: !this.closed,
      accepted: this.seq,
      inFlight: this.inFlight.size,
      scannerState: this.searchLoop.state,
    };
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this._tell();
    if (this.loopSignal) this.loopSignal.fire('shutdown');
    if (this.searchLoop.state === 'running') {
      this.searchLoop.apply('stop');
    }
    this._tellScanner();
    if (this.loopRun) await this.loopRun;
    await Promise.all(this.inFlight);
    this.drained = true;
    this._tell();
  }

  async _configureSearch(input) {
    if (this.closed) return denied('территория Radar закрыта');
    if (input.intervalMinutes !== undefined && (input.intervalMinutes < 1 || input.intervalMinutes > 1440)) {
      return denied('интервал должен быть от 1 до 1440 минут');
    }
    if (input.minFollowers !== undefined && input.minFollowers < 0) {
      return denied('минимальное число подписчиков не может быть отрицательным');
    }
    const step = this.searchLoop.apply('configure', input);
    if (this.policy && Number.isFinite(this.searchLoop.minFollowers)) {
      this.policy.minFollowers = this.searchLoop.minFollowers;
    }
    this._tellScanner(step);
    if (this.store?.saveSetting) await this.store.saveSetting('radar.search', this.searchLoop.snapshot());
    return { kind: 'SearchConfigured', ...this.searchLoop.explain() };
  }

  _startSearch(ctx) {
    if (this.closed) return denied('приём кандидатов закрыт');
    if (!this.searchLoop.can('start')) return denied('поиск уже запущен');
    if (!this.searchLoop.queue().length) return denied('укажите хотя бы один хештег или ключевое слово');
    const step = this.searchLoop.apply('start');
    const signal = makeSignal();
    this.loopSignal = signal;
    this._tellScanner(step);
    this._tell();
    this.loopRun = this._runSearchLoop(signal, ctx).finally(() => {
      if (this.loopSignal === signal) {
        this.loopSignal = null;
        this.loopRun = null;
      }
      this._tellScanner();
      this._tell();
    });
    return { kind: 'SearchStarted', nextQuery: this.searchLoop.currentTarget()?.value || null };
  }

  _stopSearch() {
    if (!this.searchLoop.can('stop')) return denied('поиск уже остановлен');
    if (this.loopSignal) this.loopSignal.fire('stop');
    const step = this.searchLoop.apply('stop');
    this._tellScanner(step);
    this._tell();
    return { kind: 'SearchStopped' };
  }

  async _runSearchLoop(signal, ctx) {
    while (!this.closed && !signal.fired && this.searchLoop.state === 'running') {
      const target = this.searchLoop.currentTarget();
      if (!target) {
        if (this.searchLoop.can('stop')) {
          const stopStep = this.searchLoop.apply('stop');
          this._tellScanner(stopStep);
        }
        break;
      }

      const cycleNo = this.searchLoop.cyclesRun + 1;
      const cycleNode = this.scannerNode.child({
        nodeType: NODE_TYPES.SCAN_CYCLE,
        title: `Цикл #${cycleNo}: ${target.value}`,
      });
      cycleNode.start({ stage: 'searching', query: target.value, kind: target.kind });

      let foundCount = 0;
      let errMsg = null;
      try {
        const results = await this._querySource(target);
        if (signal.fired || this.closed) {
          cycleNode.cancel({ stage: 'stopped', reason: signal.fired || 'closed' });
          break;
        }
        for (const item of results) {
          if (foundCount >= this.maxPerCycle) break;
          const clean = String(item?.handle || item || '').replace(/^@+/, '').trim();
          if (!clean) continue;
          const key = clean.toLowerCase();
          if (this.seenHandles.has(key)) continue;
          this.seenHandles.add(key);
          foundCount += 1;
          this._submit({
            handle: clean,
            niche: target.value.slice(0, 40),
            source: target.kind === 'hashtag' ? 'hashtag' : 'search',
          }, ctx);
        }
        cycleNode.complete({ stage: 'done', query: target.value, foundCount });
      } catch (error) {
        errMsg = error.message;
        cycleNode.fail(error, { stage: 'failed', query: target.value });
      }

      if (signal.fired || this.closed || this.searchLoop.state !== 'running') break;

      const intervalMs = Math.max(1, this.searchLoop.intervalMinutes) * 60 * 1000;
      const ranAt = this.clock.iso();
      const tickStep = this.searchLoop.apply('tick', {
        query: target.value,
        foundCount,
        error: errMsg,
        ranAt,
        nextRunAt: `через ${this.searchLoop.intervalMinutes} мин.`,
      });
      this._tellScanner(tickStep);
      if (this.store?.saveSetting) {
        await this.store.saveSetting('radar.search', this.searchLoop.snapshot()).catch(() => {});
      }

      const stopped = await sleepUnlessFired(this.clock, intervalMs, signal);
      if (stopped) break;
    }
  }

  async _querySource(target) {
    if (!this.discoverySource) return [];
    const criteria = {
      language: this.searchLoop.language,
      countries: this.searchLoop.countries,
      minFollowers: this.searchLoop.minFollowers,
      limit: this.maxPerCycle,
    };
    if (target.kind === 'hashtag' && typeof this.discoverySource.searchByHashtag === 'function') {
      return (await this.discoverySource.searchByHashtag(target.value, criteria)) || [];
    }
    if (target.kind === 'keyword' && typeof this.discoverySource.searchByKeyword === 'function') {
      return (await this.discoverySource.searchByKeyword(target.value, criteria)) || [];
    }
    return [];
  }

  _submit(input, ctx) {
    if (this.closed) return denied('приём кандидатов закрыт');
    const id = `R-${++this.seq}`;
    const handle = input.handle.replace(/^@+/, '');
    const deadline = this.clock.nowMs() + this.budgetMs;
    const signal = makeSignal();
    const timer = this.clock.timerAt(deadline);
    timer.fired.then(() => signal.fire('expire'));
    this.live.set(id, signal);
    const run = this.processCandidate
      .run({ id, handle, niche: input.niche || 'general', source: input.source || 'search' },
        { ...ctx, parentNode: this.node, deadline, signal, trace: id })
      .catch(error => ({ ok: false, code: 'crashed', detail: error.message }))
      .then(outcome => {
        timer.cancel();
        this.live.delete(id);
        this.outcomes.set(id, outcome);
        while (this.outcomes.size > this.keep) this.outcomes.delete(this.outcomes.keys().next().value);
        this.inFlight.delete(run);
        this._tell();
      });
    this.inFlight.add(run);
    this._tell();
    return { kind: 'Submitted', id, handle };
  }
  _withdraw({ id }) {
    const signal = this.live.get(id);
    if (!signal) return denied('кандидат не в работе: завершён или не существует');
    if (signal.fired) return denied(`кандидат уже снимается: ${signal.fired}`);
    signal.fire('withdraw');
    return { kind: 'WithdrawTaken', id };
  }
  _outcome({ id }) {
    if (this.outcomes.has(id)) return { kind: 'Outcome', id, ...this.outcomes.get(id) };
    const number = Number(id.slice(2));
    return id.startsWith('R-') && number >= 1 && number <= this.seq ? { kind: 'Pending', id } : { kind: 'NotFound', id };
  }
  _tellScanner(step = null) {
    if (!this.scannerNode) return;
    this.scannerNode.syncState({
      ...this.searchLoop.explain(),
      arc: step?.arc ?? null,
      doors: scannerDoors(this.searchLoop, this.closed),
    });
  }
  _tell() {
    this.node.syncState({
      state: !this.closed ? 'accepting' : this.drained ? 'closed' : 'closing',
      doors: !this.closed ? ['Radar.submit'] : [],
      ...this.explain(),
    });
  }
}

module.exports = { Radar, ProcessCandidate, SearchLoop };
