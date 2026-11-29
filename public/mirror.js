// public/mirror.js — опорный код из process-tree-ui-canon.md, разделы 6 и 8.1
(function (global) {
  function accept(msg, lastRevision) {
    const { kind, revision, prevRevision } = msg.sync;
    if (kind === 'snapshot') return { apply: true, lastRevision: revision };
    if (lastRevision === undefined) return { resync: 'missing_snapshot' };
    if (revision <= lastRevision) return { skip: 'already_in_snapshot' };
    if (prevRevision !== lastRevision) return { resync: 'revision_gap' };
    return { apply: true, lastRevision: revision };
  }

  function partitionDoorInputs(passport, node) {
    const bound = {}, promptFields = [], payload = node.payload || {};
    for (const [key, rule] of Object.entries(passport.input || {})) {
      const canBind = rule.fromNode || key === 'id' || key === 'version';
      if (canBind && payload[key] !== undefined) bound[key] = payload[key];
      else promptFields.push([key, rule]);
    }
    return { bound, promptFields };
  }

  function mountMirror(container, { stream, namespace = null, doors = {}, actor = null, skin = 'default', skins }) {
    const state = { nodesById: {}, recent: [], stats: null, lastRevision: undefined, loading: false, buffer: [], skin, link: 'нет связи', receipt: '' };
    const streamUrl = stream || (namespace ? `/api/mirror-${namespace}` : '/api/ui-mirroring');
    const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const born = n => Number(n.nodeId.slice(n.nodeId.lastIndexOf('_') + 1));
    const allowed = door => !actor || !actor.rights || actor.rights.includes(door.permission);
    const children = parent => Object.values(state.nodesById)
      .filter(n => n.parentNodeId === (parent ? parent.nodeId : null))
      .sort((a, b) => born(a) - born(b));

    const renderDoor = (doorName, node, opts = {}) => {
      const door = doors[doorName];
      if (!door || !allowed(door)) return '';
      const part = partitionDoorInputs(door, node);
      const bound = { ...part.bound, ...(opts.preset || {}) };
      const presetKeys = new Set(Object.keys(opts.preset || {}));
      const promptFields = part.promptFields.filter(([key, rule]) => {
        if (presetKeys.has(key)) return false;
        if (opts.hideOptional && !rule.required) return false;
        return true;
      });
      const boundAttr = esc(JSON.stringify(bound));
      const extraCls = opts.className ? ` ${esc(opts.className)}` : '';
      const btnLabel = esc(opts.label || door.title);
      if (!promptFields.length) {
        return `<button type="button" class="door-btn${extraCls}" data-door="${esc(doorName)}" data-bound="${boundAttr}">${btnLabel}</button>`;
      }
      const payload = node.payload || {};
      const fieldsHtml = promptFields.map(([key, rule]) => {
        const label = esc(rule.label || key), req = rule.required ? 'required' : '';
        const preVal = opts.prefill && payload[key] !== undefined && payload[key] !== null ? String(payload[key]) : '';
        if (Array.isArray(rule.oneOf)) {
          const optsHtml = rule.oneOf.map(v => `<option value="${esc(v)}" ${preVal === String(v) ? 'selected' : ''}>${esc(v)}</option>`).join('');
          return `<label><span>${label}</span><select name="${esc(key)}" ${req}>${optsHtml}</select></label>`;
        }
        if (rule.multiline) {
          const maxLen = rule.maxLength ? `maxlength="${esc(rule.maxLength)}"` : '';
          return `<label class="field-wide"><span>${label}</span><textarea name="${esc(key)}" rows="3" ${maxLen} ${req}>${esc(preVal)}</textarea></label>`;
        }
        const type = rule.type === 'number' ? 'number' : rule.type === 'date' ? 'date' : 'text';
        const maxLen = rule.maxLength ? `maxlength="${esc(rule.maxLength)}"` : '';
        const valAttr = opts.prefill ? `value="${esc(preVal)}"` : '';
        return `<label><span>${label}</span><input name="${esc(key)}" type="${type}" ${maxLen} ${valAttr} ${req}></label>`;
      }).join(' ');
      return `<form class="door-form${extraCls}" data-door="${esc(doorName)}" data-bound="${boundAttr}">${fieldsHtml}<button type="submit">${btnLabel}</button></form>`;
    };

    const render = () => {
      const renderer = skins.get(state.skin) || skins.get('default');
      const helpers = {
        esc,
        actor,
        children,
        nodes: () => Object.values(state.nodesById),
        renderDoor: (doorName, node, opts) => (
          node && Array.isArray(node.payload?.doors) && node.payload.doors.includes(doorName)
            ? renderDoor(doorName, node, opts)
            : ''
        ),
        actions: node => (Array.isArray(node.payload?.doors) ? node.payload.doors.map(name => renderDoor(name, node)).join(' ') : ''),
      };
      const roots = children(null);
      const counts = state.stats?.statusCounts
        ? Object.entries(state.stats.statusCounts).map(([k, v]) => `<span class="stat st-${esc(k)}">${esc(k)}: ${v}</span>`).join(' ')
        : '';
      const bodyHtml = typeof renderer.renderRoot === 'function'
        ? renderer.renderRoot(roots, helpers)
        : (roots.length ? roots.map(n => renderer.renderNode(n, helpers)).join('') : '<p class="empty">узлов пока нет</p>');
      container.innerHTML = `<div class="mirror-head">
        <div><b>${esc(namespace || 'система')}</b> <span class="link">${esc(state.link)}</span> ${counts}</div>
        <button type="button" data-resync="1">Обновить</button>
      </div>
      ${state.receipt ? `<div class="receipt">${esc(state.receipt)}</div>` : ''}
      <div class="mirror-tree">${bodyHtml}</div>`;
    };

    const sendDoor = async (doorName, raw) => {
      const door = doors[doorName];
      if (!door) return;
      const url = door.method === 'GET' ? `${door.path}?${new URLSearchParams(raw)}` : door.path;
      const opts = door.method === 'GET' ? { method: 'GET' } : { method: door.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(raw) };
      const env = await (await fetch(url, opts)).json();
      state.receipt = env.ok ? `${door.title}: ${JSON.stringify(env.receipt)}` : `${door.title}: отказ ${env.code} — ${JSON.stringify(env.detail)}`;
      render();
    };

    const onClick = e => {
      if (e.target.closest('button[data-resync]')) { resync(); return; }
      const btn = e.target.closest('button[data-door]');
      if (!btn || btn.closest('form')) return;
      sendDoor(btn.dataset.door, JSON.parse(btn.dataset.bound || '{}'));
    };
    const onSubmit = e => {
      const form = e.target.closest('form[data-door]');
      if (!form) return;
      e.preventDefault();
      const raw = { ...JSON.parse(form.dataset.bound || '{}'), ...Object.fromEntries(new FormData(form)) };
      sendDoor(form.dataset.door, raw);
    };
    container.addEventListener('click', onClick);
    container.addEventListener('submit', onSubmit);

    const apply = msg => {
      if (msg.sync.kind === 'snapshot') { state.nodesById = { ...msg.nodesById }; state.recent = [...msg.recentEvents]; }
      else {
        if (msg.node) state.nodesById[msg.node.nodeId] = msg.node;
        for (const id of msg.forgottenIds || []) delete state.nodesById[id];
        state.recent = [...state.recent, msg.event].slice(-50);
      }
      state.stats = msg.stats;
    };
    const take = msg => {
      if (state.loading) { state.buffer.push(msg); return; }
      const v = accept(msg, state.lastRevision);
      if (v.resync) { resync(); return; }
      if (v.skip) return;
      state.lastRevision = v.lastRevision;
      apply(msg);
      render();
    };
    const resync = async () => {
      if (state.loading) return;
      state.loading = true; state.link = 'пересинхронизация'; render();
      try {
        const snap = await (await fetch(streamUrl)).json();
        state.loading = false; state.link = 'на связи';
        take(snap);
        for (const msg of state.buffer.splice(0)) take(msg);
      } catch (_) { state.loading = false; state.link = 'нет связи'; render(); }
    };

    const live = new EventSource(`${streamUrl}/live`);
    live.onopen = resync;
    live.onmessage = e => take(JSON.parse(e.data));
    live.onerror = () => { state.link = 'нет связи'; state.lastRevision = undefined; render(); };

    return {
      resync,
      unmount() { live.close(); container.removeEventListener('click', onClick); container.removeEventListener('submit', onSubmit); container.innerHTML = ''; },
    };
  }

  global.MirrorKit = { accept, partitionDoorInputs, mountMirror };
})(window);
