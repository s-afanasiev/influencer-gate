// public/skins.js — реестр видов и вид по умолчанию (process-tree-ui-canon.md, раздел 8)
(function (global) {
  const registry = new Map();
  const skins = {
    register(id, skin) {
      if (typeof skin.renderNode !== 'function') throw new Error(`skin "${id}" must provide renderNode`);
      registry.set(id, skin);
    },
    get: id => registry.get(id) || null,
    list: () => [...registry.keys()],
  };

  function renderPayload(payload, esc) {
    if (!payload || typeof payload !== 'object') return '';
    const progressFields = Array.isArray(payload.progress_fields) ? payload.progress_fields : [];
    const entries = Object.entries(payload)
      .filter(([k, v]) => v !== null && v !== undefined && k !== 'doors' && k !== 'progress_fields')
      .slice(0, 10);
    if (!entries.length) return '';
    return `<dl class="payload">${entries.map(([k, v]) => {
      if (progressFields.includes(k) && typeof v === 'number') {
        const pct = Math.max(0, Math.min(100, v));
        return `<dt>${esc(k)}</dt><dd><progress value="${pct}" max="100"></progress> ${pct}%</dd>`;
      }
      const raw = typeof v === 'object' ? JSON.stringify(v) : String(v);
      const short = raw.length > 160 ? raw.slice(0, 160) + '…' : raw;
      return `<dt>${esc(k)}</dt><dd title="${esc(raw)}">${esc(short)}</dd>`;
    }).join('')}</dl>`;
  }

  skins.register('default', {
    label: 'Карточки',
    renderNode(node, helpers) {
      const { esc, children, actions } = helpers;
      const kids = children(node);
      const cls = `node kind-${esc(node.kind)} st-${esc(node.displayStatus || 'unknown')}`;
      return `<div class="${cls}" data-node="${esc(node.nodeId)}">
        <div class="node-head">
          <span class="node-title">${esc(node.title)}</span>
          <span class="badge st-${esc(node.displayStatus || 'unknown')}">${esc(node.status)}</span>
        </div>
        <div class="node-meta">${esc(node.nodeType)} · ${esc(node.updatedAt || '')}</div>
        ${renderPayload(node.payload, esc)}
        <div class="node-actions">${actions(node)}</div>
        ${kids.length ? `<div class="node-children">${kids.map(k => this.renderNode(k, helpers)).join('')}</div>` : ''}
      </div>`;
    },
  });

  global.MirrorSkins = skins;
})(window);
