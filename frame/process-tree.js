// frame/process-tree.js — опорный код из process-tree-ui-canon.md, раздел 5
const plain = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const HANDLE_CLASSES = { created: 'created', started: 'running', completed: 'completed', cancelled: 'cancelled', failed: 'failed' };
const TERMINAL = ['completed', 'cancelled', 'failed'];
const OPEN = ['created', 'running'];
const LIMITS = { secret: /token|password|secret|cookie|session|authorization/i, maxLength: 2000, maxKeys: 40 };

function guarded(value, { secret, maxLength, maxKeys }) {   // предел и секреты: поле остаётся видимым, значение — нет
  if (!value || typeof value !== 'object' || Array.isArray(value)) return plain(value);
  return Object.fromEntries(Object.entries(value).slice(0, maxKeys).map(([key, v]) =>
    [key, secret.test(key) ? '[скрыто]' : typeof v === 'string' && v.length > maxLength ? v.slice(0, maxLength) + '…' : plain(v)]));
}

const ARCS = {                                   // вход → из каких классов → действие вехи
  start:    { from: ['created'], action: 'started' },
  update:   { from: OPEN },
  complete: { from: OPEN, action: 'completed' },
  cancel:   { from: OPEN, action: 'cancelled' },
  fail:     { from: OPEN, action: 'failed' },
};

class ProcessTree {
  constructor({ now, historyLimit = 500, limits = LIMITS } = {}) {
    if (typeof now !== 'function') throw new Error('ProcessTree: часы обязательны — передай now');   // каркас не читает время сам
    Object.assign(this, { nodes: new Map(), history: [], listeners: new Set(), queue: [], draining: false,
                          revision: 0, counter: 0, historyLimit, limits, now, classes: { ...HANDLE_CLASSES }, scopedClasses: {} });
  }
  declareStatuses(table, namespace) {                       // слово ручки переобъявить нельзя; таблица общая или территории
    for (const status of Object.keys(table)) if (Object.hasOwn(HANDLE_CLASSES, status)) throw new Error(`ProcessTree: «${status}» — слово ручки`);
    if (namespace) this.scopedClasses[namespace] = { ...(this.scopedClasses[namespace] || {}), ...table };
    else Object.assign(this.classes, table);
  }
  classify(status, namespace) {
    const scoped = namespace && this.scopedClasses[namespace];
    if (scoped && Object.hasOwn(scoped, status)) return scoped[status];
    return Object.hasOwn(this.classes, status) ? this.classes[status] : 'unknown';
  }
  isTerminal(status, namespace) { return TERMINAL.includes(this.classify(status, namespace)); }
  scope(namespace, statuses) {                              // ручка автономной территории (П28): свой словарь и корневой namespace
    if (statuses) this.declareStatuses(statuses, namespace);
    return { root: spec => this.root({ ...spec, namespace }) };
  }
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  root(spec) { return this._create(spec, null); }           // корень рождает точка сборки
  _create({ nodeType, kind = 'work', title, payload = {}, namespace }, parentNodeId) {
    const parent = parentNodeId ? this.nodes.get(parentNodeId) : null;
    const ns = namespace || parent?.namespace || null;
    const nodeId = `${ns ? `${ns}:` : ''}${nodeType.toLowerCase()}_${++this.counter}`, now = this.now();
    const node = { nodeId, parentNodeId, namespace: ns, nodeType, kind, title: title || nodeType, status: 'created',
                   payload: guarded(payload, this.limits), state: null, createdAt: now, updatedAt: now };
    this.nodes.set(nodeId, node);
    this._emit('created', node);
    return this._handle(nodeId);
  }
  _update(nodeId, input, patch) {
    const prev = this.nodes.get(nodeId), arc = ARCS[input];
    if (!prev) throw new Error(`ProcessTree: узел не найден: ${nodeId}`);
    const from = this.classify(prev.status, prev.namespace);
    const legal = input === 'syncState'                     // сущность говорит syncState, работа — слова дуг; конец окончателен у обеих
      ? prev.kind === 'entity' && !TERMINAL.includes(from) && Boolean(patch.status)
      : prev.kind === 'work' && arc.from.includes(from);
    if (!legal) throw new Error(`ProcessTree: ${input} из состояния ${from} запрещён — ${prev.title}`);
    const node = { ...prev, status: patch.status || prev.status,
                   state: patch.state === undefined ? prev.state : guarded(patch.state, this.limits),
                   payload: { ...prev.payload, ...(guarded(patch.payload, this.limits) || {}) }, updatedAt: this.now() };
    this.nodes.set(nodeId, node);
    const cls = this.classify(node.status, node.namespace); // действие для update и syncState выводится из класса
    const inferred = TERMINAL.includes(cls) ? cls : from === 'created' && cls !== 'created' ? 'started' : 'updated';
    this._emit(arc?.action || inferred, node);
  }
  _handle(nodeId) {
    const to = (input, patch) => this._update(nodeId, input, patch);
    return {
      nodeId,
      child:     spec => this._create(spec, nodeId),
      start:     p => to('start', { status: 'started', payload: p }),
      update:    p => to('update', { payload: p }),
      syncState: s => to('syncState', { status: s?.state, state: s, payload: s }),
      complete:  p => to('complete', { status: 'completed', payload: p }),
      cancel:    p => to('cancel', { status: 'cancelled', payload: p }),
      fail: (error, p) => to('fail', { status: 'failed', payload: { ...p, errorMessage: error.message, errorStack: error.stack } }),
      snapshot:  () => plain(this.nodes.get(nodeId)),
    };
  }
  _emit(action, node, extra = {}) {
    const prevRevision = this.revision++;
    const event = { event_id: `bcast.process_tree.node_${action}`, action, node: plain(node),
                    timestamp: this.now(), ...extra,
                    sync: { stream: 'process-tree', kind: 'live', revision: this.revision, prevRevision } };
    this.history = [...this.history, event].slice(-this.historyLimit);
    this.queue.push(event);                                 // очередь: веха, рождённая подписчиком (forget из моста),
    if (this.draining) return;                              // уходит всем после текущей — порядок ревизий сохраняется
    this.draining = true;
    try { while (this.queue.length) { const next = this.queue.shift(); for (const listener of [...this.listeners]) listener(next); } }
    finally { this.draining = false; }
  }
  getSnapshot() {
    return { nodesById: Object.fromEntries([...this.nodes].map(([id, n]) => [id, plain(n)])),
             eventsHistory: plain(this.history), generatedAt: this.now(),
             sync: { stream: 'process-tree', kind: 'snapshot', revision: this.revision } };
  }
  forget(nodeId) {                                          // смерть узла: уходит со всем поддеревом
    if (!this.nodes.has(nodeId)) return;
    const node = this.nodes.get(nodeId), ids = [nodeId];
    for (const id of ids) for (const n of this.nodes.values()) if (n.parentNodeId === id) ids.push(n.nodeId);
    ids.forEach(id => this.nodes.delete(id));
    this._emit('forgotten', node, { forgottenIds: ids });
  }
}

module.exports = { ProcessTree, HANDLE_CLASSES, TERMINAL, OPEN, LIMITS, ARCS, plain, guarded };
