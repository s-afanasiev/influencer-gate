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

  skins.register('radar-search', {
    label: 'Radar · Поиск',
    renderNode(node, helpers) {
      return skins.get('default').renderNode(node, helpers);
    },
    renderRoot(_roots, helpers) {
      const { esc, nodes, renderDoor, actions } = helpers;
      const all = nodes();
      const radarRoot = all.find(n => n.nodeType === 'Radar');
      const scanner = all.find(n => n.nodeType === 'RadarScanner');
      const pool = all.find(n => n.nodeType === 'EnrichPool');
      const cycles = all.filter(n => n.nodeType === 'ScanCycle').slice(-5).reverse();
      const candidates = all.filter(n => n.nodeType === 'Candidate').slice(-30).reverse();

      const sp = scanner?.payload || {};
      const queueItems = [
        ...(Array.isArray(sp.hashtagList) ? sp.hashtagList : []),
        ...(Array.isArray(sp.keywordList) ? sp.keywordList : []),
      ];
      const queueHtml = queueItems.length
        ? `<div class="queue-pills">${queueItems.map(item => {
            const active = sp.nextQuery === item ? ' pill-active' : '';
            return `<span class="pill${active}">${esc(item)}</span>`;
          }).join('')}</div>`
        : '<div class="muted">Очередь пуста — добавьте хештеги или ключевые слова ниже.</div>';

      const scannerBlock = scanner ? `
        <section class="card-block">
          <div class="block-head">
            <div>
              <h2>Циклический поиск (HikerAPI)</h2>
              <div class="node-meta">
                Статус: <span class="badge st-${esc(scanner.displayStatus || 'idle')}">${esc(scanner.status)}</span>
                · Циклов: <b>${esc(sp.cyclesRun ?? 0)}</b>
                ${sp.lastQuery ? ` · Последний: <b>${esc(sp.lastQuery)}</b> (найдено ${esc(sp.lastFoundCount ?? 0)})` : ''}
                ${sp.nextRunAt ? ` · Следующий: ${esc(sp.nextRunAt)}` : ''}
                ${sp.lastError ? ` · <span class="err-text">Ошибка: ${esc(sp.lastError)}</span>` : ''}
              </div>
            </div>
            <div class="head-controls">
              ${renderDoor('Radar.startSearch', scanner, { className: 'btn-start' })}
              ${renderDoor('Radar.stopSearch', scanner, { className: 'btn-stop' })}
            </div>
          </div>

          <div class="sub-block">
            <div class="sub-label">Очередь ротации (следующий выделен):</div>
            ${queueHtml}
          </div>

          <div class="sub-block">
            <div class="sub-label">Критерии поиска</div>
            ${renderDoor('Radar.configureSearch', scanner, { prefill: true, className: 'criteria-grid' })}
          </div>

          ${cycles.length ? `<div class="sub-block">
            <div class="sub-label">Последние циклы</div>
            <div class="cycle-list">${cycles.map(c => `
              <div class="cycle-row">
                <span class="badge st-${esc(c.displayStatus || 'unknown')}">${esc(c.status)}</span>
                <span>${esc(c.title)}</span>
                <span class="muted">${esc(c.payload?.foundCount !== undefined ? `найдено: ${c.payload.foundCount}` : (c.payload?.stage || ''))}</span>
              </div>`).join('')}
            </div>
          </div>` : ''}
        </section>` : '<p class="empty">Узел RadarScanner ещё не загружен…</p>';

      const manualBlock = radarRoot ? `
        <section class="card-block">
          <div class="block-head">
            <h3>Ручное добавление кандидата</h3>
            ${pool ? `<span class="badge st-${esc(pool.displayStatus || 'idle')}">Слоты обогащения: ${esc(pool.payload?.busy ?? 0)}/${esc(pool.payload?.size ?? 0)}</span>` : ''}
          </div>
          ${renderDoor('Radar.submit', radarRoot, { className: 'inline-form' })}
        </section>` : '';

      const candRows = candidates.length ? `
        <table class="data-table">
          <thead><tr><th>ID</th><th>Блогер</th><th>Ниша / Источник</th><th>Подписчики</th><th>ER %</th><th>Скор</th><th>Статус</th><th>Сделка / Причина</th><th>Действия</th></tr></thead>
          <tbody>
            ${candidates.map(c => {
              const p = c.payload || {};
              return `<tr>
                <td>${esc(p.id || c.nodeId)}</td>
                <td><b>@${esc(p.handle || '')}</b></td>
                <td>${esc(p.niche || '')} <span class="muted">(${esc(p.source || '')})</span></td>
                <td>${esc(p.followers ?? '—')}</td>
                <td>${esc(p.er ?? '—')}</td>
                <td>${esc(p.score ?? '—')}</td>
                <td><span class="badge st-${esc(c.displayStatus || 'unknown')}">${esc(c.status)}</span></td>
                <td class="muted">${esc(p.dealId || p.reason || p.error || '—')}</td>
                <td>${actions(c)}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>` : '<p class="empty">Кандидатов пока нет — запустите поиск или добавьте вручную.</p>';

      return `${scannerBlock}${manualBlock}
        <section class="card-block">
          <h3>Лента кандидатов (${candidates.length})</h3>
          ${candRows}
        </section>`;
    },
  });

  global.MirrorSkins = skins;
})(window);
