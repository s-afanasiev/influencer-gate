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
              ${renderDoor('Radar.startSearch', scanner, { className: 'btn-start', saveFirst: 'Radar.configureSearch' })}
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

  const STAGE_LABELS = {
    offer_sent: 'Оффер отправлен',
    replied: 'Ответил',
    negotiating: 'Переговоры',
    agreed: 'Согласовано',
    date_scheduled: 'Дата назначена',
    published: 'Реклама вышла',
    followers_arrived: 'Пришли подписчики',
    silent: 'Молчащие',
  };

  function formatDateShort(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
  }

  function formatAgo(iso) {
    if (!iso) return '—';
    const ms = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(ms) || ms < 0) return formatDateShort(iso);
    const hours = Math.floor(ms / 3600000);
    if (hours < 1) return '< 1 ч назад';
    if (hours < 24) return `${hours} ч назад`;
    const days = Math.floor(hours / 24);
    return `${days} дн. назад`;
  }

  function registerDealsTableSkin(id, label, filterState, renderHeader, renderRow) {
    skins.register(id, {
      label,
      renderNode(node, helpers) { return skins.get('default').renderNode(node, helpers); },
      renderRoot(_roots, helpers) {
        const { esc, nodes, renderDoor } = helpers;
        const all = nodes();
        const dealsRoot = all.find(n => n.nodeType === 'Deals');
        const list = all.filter(n => n.nodeType === 'Deal' && n.status === filterState);

        const addBlock = filterState === 'found' && dealsRoot ? `
          <section class="card-block">
            <h3>Добавить блогера вручную</h3>
            ${renderDoor('Deals.register', dealsRoot, { className: 'inline-form' })}
          </section>` : '';

        const tableHtml = list.length ? `
          <table class="data-table">
            <thead><tr>${renderHeader()}</tr></thead>
            <tbody>${list.map(d => renderRow(d, helpers)).join('')}</tbody>
          </table>` : `<p class="empty">В разделе «${esc(label)}» пока нет блогеров.</p>`;

        return `${addBlock}
          <section class="card-block">
            <div class="block-head">
              <h2>${esc(label)} (${list.length})</h2>
            </div>
            ${tableHtml}
          </section>`;
      },
    });
  }

  registerDealsTableSkin(
    'deals-found',
    'Найдено',
    'found',
    () => '<th>Блогер</th><th>Подписчики</th><th>Ниша</th><th>ER / Скор</th><th>Стоимость</th><th>Действия</th>',
    (d, { esc, renderDoor }) => {
      const p = d.payload || {};
      return `<tr>
        <td><b>@${esc(p.handle || '')}</b> <span class="muted">${esc(p.id || '')}</span></td>
        <td>${esc(p.followers ?? '—')}</td>
        <td>${esc(p.niche || '—')}</td>
        <td>${esc(p.er ?? '—')}% / ${esc(p.score ?? '—')}</td>
        <td>${esc(p.estimatedCost ?? '—')}</td>
        <td class="row-actions">
          ${renderDoor('Deals.take', d, { hideOptional: true, label: 'Работаем', className: 'btn-start' })}
          ${renderDoor('Deals.hide', d, { hideOptional: true, label: 'Скрыть', className: 'btn-muted' })}
        </td>
      </tr>`;
    },
  );

  registerDealsTableSkin(
    'deals-working',
    'Работаем',
    'working',
    () => '<th>Блогер</th><th>Менеджер</th><th>Этап</th><th>В работе с</th><th>Оффер отправлен</th><th>Стоимость</th><th>Действия</th>',
    (d, { esc, renderDoor }) => {
      const p = d.payload || {};
      return `<tr>
        <td><b>@${esc(p.handle || '')}</b> <span class="muted">${esc(p.id || '')}</span></td>
        <td>${esc(p.manager || '—')}</td>
        <td><span class="badge st-running">${esc(STAGE_LABELS[p.chatStage] || p.chatStage || '—')}</span></td>
        <td>${esc(formatDateShort(p.takenAt))}</td>
        <td>${esc(formatAgo(p.offerSentAt))}</td>
        <td>${esc(p.estimatedCost ?? '—')}</td>
        <td class="row-actions">
          ${renderDoor('Deals.advance', d, { prefill: true, label: 'Этап', className: 'compact-form' })}
          ${renderDoor('Deals.pause', d, { preset: { pauseKind: 'theirs_busy' }, hideOptional: true, label: 'Отложить', className: 'btn-warn' })}
          ${renderDoor('Deals.close', d, { preset: { outcome: 'rejected' }, hideOptional: true, label: 'Отказ', className: 'btn-stop' })}
        </td>
      </tr>`;
    },
  );

  registerDealsTableSkin(
    'deals-paused',
    'Пауза',
    'paused',
    () => '<th>Блогер</th><th>Менеджер</th><th>Причина</th><th>Комментарий</th><th>Действия</th>',
    (d, { esc, renderDoor }) => {
      const p = d.payload || {};
      return `<tr>
        <td><b>@${esc(p.handle || '')}</b> <span class="muted">${esc(p.id || '')}</span></td>
        <td>${esc(p.manager || '—')}</td>
        <td>${esc(p.pauseKind || '—')}</td>
        <td class="muted">${esc(p.pauseReason || '—')}</td>
        <td class="row-actions">
          ${renderDoor('Deals.resume', d, { label: 'Вернуть в работу', className: 'btn-start' })}
          ${renderDoor('Deals.close', d, { preset: { outcome: 'rejected' }, hideOptional: true, label: 'Отказ', className: 'btn-stop' })}
        </td>
      </tr>`;
    },
  );

  registerDealsTableSkin(
    'deals-hidden',
    'Скрытые',
    'hidden',
    () => '<th>Блогер</th><th>Подписчики</th><th>Ниша</th><th>Причина</th><th>Действия</th>',
    (d, { esc, renderDoor }) => {
      const p = d.payload || {};
      return `<tr>
        <td><b>@${esc(p.handle || '')}</b> <span class="muted">${esc(p.id || '')}</span></td>
        <td>${esc(p.followers ?? '—')}</td>
        <td>${esc(p.niche || '—')}</td>
        <td class="muted">${esc(p.closeNote || '—')}</td>
        <td class="row-actions">
          ${renderDoor('Deals.unhide', d, { label: 'Вернуть в Найдено', className: 'btn-start' })}
        </td>
      </tr>`;
    },
  );

  registerDealsTableSkin(
    'deals-rejected',
    'Отказ',
    'rejected',
    () => '<th>Блогер</th><th>Менеджер</th><th>Подписчики</th><th>Комментарий</th>',
    (d, { esc }) => {
      const p = d.payload || {};
      return `<tr>
        <td><b>@${esc(p.handle || '')}</b> <span class="muted">${esc(p.id || '')}</span></td>
        <td>${esc(p.manager || '—')}</td>
        <td>${esc(p.followers ?? '—')}</td>
        <td class="muted">${esc(p.closeNote || '—')}</td>
      </tr>`;
    },
  );

  const KANBAN_COLUMNS = [
    { key: 'offer_sent', title: 'Оффер отправлен', match: d => d.status === 'working' && d.payload?.chatStage === 'offer_sent' },
    { key: 'negotiating', title: 'Переговоры', match: d => d.status === 'working' && (!d.payload?.chatStage || d.payload?.chatStage === 'negotiating' || d.payload?.chatStage === 'replied') },
    { key: 'agreed', title: 'Согласовано', match: d => d.status === 'working' && d.payload?.chatStage === 'agreed' },
    { key: 'date_scheduled', title: 'Дата назначена', match: d => d.status === 'working' && d.payload?.chatStage === 'date_scheduled' },
    { key: 'published', title: 'Реклама вышла', match: d => d.status === 'working' && d.payload?.chatStage === 'published' },
    { key: 'followers_arrived', title: 'Пришли подписчики', match: d => (d.status === 'working' && d.payload?.chatStage === 'followers_arrived') || d.status === 'won' },
    { key: 'silent', title: 'Молчащие', match: d => d.status === 'working' && d.payload?.chatStage === 'silent' },
    { key: 'paused', title: 'Пауза', match: d => d.status === 'paused' },
    { key: 'rejected', title: 'Отказ', match: d => d.status === 'rejected' },
  ];

  skins.register('deals-kanban', {
    label: 'Канбан',
    renderNode(node, helpers) { return skins.get('default').renderNode(node, helpers); },
    renderRoot(_roots, helpers) {
      const { esc, nodes, renderDoor } = helpers;
      const deals = nodes().filter(n => n.nodeType === 'Deal');
      return `<div class="kanban-board">
        ${KANBAN_COLUMNS.map(col => {
          const items = deals.filter(col.match);
          return `<div class="kanban-col">
            <div class="kanban-col-head"><span>${esc(col.title)}</span><span class="badge">${items.length}</span></div>
            <div class="kanban-cards">
              ${items.length ? items.map(d => {
                const p = d.payload || {};
                return `<div class="kanban-card">
                  <div class="node-head"><b>@${esc(p.handle || '')}</b><span class="muted">${esc(p.id || '')}</span></div>
                  <div class="node-meta">Менеджер: ${esc(p.manager || '—')} · ${esc(p.followers ?? '—')} подп.</div>
                  ${p.estimatedCost ? `<div class="node-meta">Бюджет: ${esc(p.estimatedCost)}</div>` : ''}
                  <div class="kanban-actions">
                    ${renderDoor('Deals.advance', d, { prefill: true, label: '→', className: 'compact-form' })}
                    ${renderDoor('Deals.resume', d, { label: 'Вернуть', className: 'btn-start' })}
                    ${renderDoor('Deals.pause', d, { preset: { pauseKind: 'theirs_busy' }, hideOptional: true, label: 'Пауза', className: 'btn-warn' })}
                    ${renderDoor('Deals.close', d, { preset: { outcome: 'rejected' }, hideOptional: true, label: 'Отказ', className: 'btn-stop' })}
                  </div>
                </div>`;
              }).join('') : '<div class="muted">—</div>'}
            </div>
          </div>`;
        }).join('')}
      </div>`;
    },
  });

  skins.register('envoy-workspace', {
    label: 'Envoy · Настройки и диалоги',
    renderNode(node, helpers) { return skins.get('default').renderNode(node, helpers); },
    renderRoot(_roots, helpers) {
      const { esc, nodes, renderDoor, actions } = helpers;
      const all = nodes();
      const envoyRoot = all.find(n => n.nodeType === 'Envoy');
      const persona = all.find(n => n.nodeType === 'EnvoyPersona');
      const queue = all.find(n => n.nodeType === 'OutboundQueue');
      const turns = all.filter(n => n.nodeType === 'DialogueTurn').slice(-20).reverse();

      const personaBlock = persona ? `
        <section class="card-block">
          <div class="block-head">
            <div>
              <h2>Настройки персоны Envoy</h2>
              <div class="node-meta">Версия: ${esc(persona.payload?.version ?? 1)} · Используется для генерации черновиков и первых приветствий</div>
            </div>
          </div>
          <div class="sub-block">
            ${renderDoor('Envoy.updatePersona', persona, { prefill: true, className: 'persona-grid' })}
          </div>
        </section>` : '';

      const receiveBlock = envoyRoot ? `
        <section class="card-block">
          <div class="block-head">
            <h3>Тестовое входящее сообщение</h3>
            ${queue ? `<span class="badge st-${esc(queue.displayStatus || 'idle')}">Очередь недоставленных: ${esc(queue.payload?.pending ?? 0)}</span>` : ''}
          </div>
          ${renderDoor('Envoy.receive', envoyRoot, { className: 'inline-form' })}
        </section>` : '';

      const turnsBlock = `
        <section class="card-block">
          <h3>Активные диалоги и согласования (${turns.length})</h3>
          ${turns.length ? turns.map(t => skins.get('default').renderNode(t, helpers)).join('') : '<p class="empty">Диалогов пока нет.</p>'}
        </section>`;

      return `${personaBlock}${receiveBlock}${turnsBlock}`;
    },
  });

  skins.register('team-account', {
    label: 'Личный кабинет менеджера',
    renderNode(node, helpers) { return skins.get('default').renderNode(node, helpers); },
    renderRoot(_roots, helpers) {
      const { esc, actor, nodes, renderDoor } = helpers;
      const all = nodes();
      const teamRoot = all.find(n => n.nodeType === 'Team');
      const meNode = actor?.email
        ? all.find(n => n.nodeType === 'TeamMember' && n.payload?.email === actor.email)
        : null;

      if (!actor?.authenticated) {
        return `<section class="card-block">
          <h2>Личный кабинет менеджера</h2>
          <p class="muted">Войдите или зарегистрируйтесь по email выше, чтобы привязать свой Telegram ID и получать черновики ответов от Envoy.</p>
        </section>`;
      }

      const p = meNode?.payload || actor;
      const targetNode = meNode || teamRoot;
      return `<section class="card-block">
        <div class="block-head">
          <div>
            <h2>Личный кабинет: ${esc(p.name || actor.name)}</h2>
            <div class="node-meta">Email: <b>${esc(p.email || actor.email)}</b> · Роль: <span class="badge st-idle">${esc(p.role || actor.role)}</span></div>
          </div>
        </div>
        <div class="sub-block">
          <div class="sub-label">Привязка Telegram ID (для получения шаблонов и черновиков Envoy)</div>
          <div class="node-meta" style="margin-bottom:8px;">Текущий Telegram ID: <b>${esc(p.telegramId || 'не привязан')}</b></div>
          ${targetNode ? renderDoor('Team.linkMyTelegram', targetNode, { prefill: true, className: 'inline-form' }) : ''}
        </div>
      </section>`;
    },
  });

  skins.register('team-admin', {
    label: 'Админ · Пользователи',
    renderNode(node, helpers) { return skins.get('default').renderNode(node, helpers); },
    renderRoot(_roots, helpers) {
      const { esc, nodes, renderDoor } = helpers;
      const members = nodes().filter(n => n.nodeType === 'TeamMember');
      const rows = members.length ? `
        <table class="data-table">
          <thead><tr><th>ID</th><th>Имя</th><th>Email</th><th>Роль</th><th>Telegram ID</th><th>Управление ролью</th></tr></thead>
          <tbody>
            ${members.map(m => {
              const p = m.payload || {};
              const isAdmin = p.role === 'admin';
              const nextRole = isAdmin ? 'manager' : 'admin';
              const btnLabel = isAdmin ? 'Сделать менеджером' : 'Сделать админом';
              const btnCls = isAdmin ? 'btn-muted' : 'btn-start';
              return `<tr>
                <td>${esc(p.id || '')}</td>
                <td><b>${esc(p.name || '')}</b></td>
                <td>${esc(p.email || '')}</td>
                <td><span class="badge ${isAdmin ? 'st-completed' : 'st-idle'}">${esc(p.role || 'manager')}</span></td>
                <td>${esc(p.telegramId || '—')}</td>
                <td>${renderDoor('Team.setRole', m, { preset: { role: nextRole }, label: btnLabel, className: btnCls })}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>` : '<p class="empty">Зарегистрированных пользователей пока нет. Первый зарегистрированный пользователь автоматически становится админом.</p>';

      return `<section class="card-block">
        <h2>Пользователи и роли (${members.length})</h2>
        ${rows}
      </section>`;
    },
  });

  global.MirrorSkins = skins;
})(window);
