// assembly.js — точка сборки Influencer Gate (П3, П6, П20)
const path = require('node:path');
const { ProcessTree } = require('./frame/process-tree');
const { UiMirroring } = require('./frame/ui-mirroring');
const { loggerBridge, retentionBridge } = require('./frame/bridge');
const { routesFrom } = require('./frame/action-spec');
const { ResourcePool, AnswerDesk } = require('./frame/waiting');
const { WebServer } = require('./transport/web-server');

const { Radar, ProcessCandidate } = require('./radar');
const { StartEnrich, EnrichProfile } = require('./radar/steps/enrich');
const { ScoreCandidate } = require('./radar/steps/score');
const RADAR = require('./radar/vocabulary');

const { Deals } = require('./deals');
const DEALS = require('./deals/vocabulary');

const { Envoy, HandleTurn, OutboundQueue } = require('./envoy');
const { BatchInbox } = require('./envoy/steps/batch-inbox');
const { AnalyzeDraft } = require('./envoy/steps/analyze-draft');
const { AwaitManager } = require('./envoy/steps/await-manager');
const { DeliverMessage } = require('./envoy/steps/deliver-message');
const ENVOY = require('./envoy/vocabulary');

const ALL_RIGHTS = [
  'radar.read', 'radar.write',
  'deals.read', 'deals.write',
  'envoy.read', 'envoy.write',
];

const DECLARATION = Object.freeze({
  port: 4500,
  host: '127.0.0.1',
  publicDir: path.join(__dirname, 'public'),
  actor: { name: 'оператор', rights: ALL_RIGHTS },
  keep: 30,
  radar: {
    enrichSlots: 2,
    enrichMs: 1200,
    budgetMs: 30000,
    policy: { minFollowers: 5000, minEr: 2.0, maxFakeScore: 0.35, minScore: 60 },
  },
  envoy: {
    batchMs: 1500,
    approvalWaitMs: 45000,
    budgetMs: 60000,
  },
});

function assemble(world, declaration = DECLARATION) {
  const { clock, store, discoverySource, llm, messenger, telegramWebhook = null, log = null, resolveActor = null } = world;
  const cfg = {
    ...DECLARATION,
    ...declaration,
    radar: { ...DECLARATION.radar, ...(declaration.radar || {}), policy: { ...DECLARATION.radar.policy, ...(declaration.radar?.policy || {}) } },
    envoy: { ...DECLARATION.envoy, ...(declaration.envoy || {}) },
  };

  const tree = new ProcessTree({ now: clock.iso });
  tree.declareStatuses({ up: 'idle', down: 'completed' });
  tree.declareStatuses(RADAR.STATUSES, RADAR.NAMESPACE);
  tree.declareStatuses(DEALS.STATUSES, DEALS.NAMESPACE);
  tree.declareStatuses(ENVOY.STATUSES, ENVOY.NAMESPACE);

  const mirroring = new UiMirroring(tree);
  const radarMirror = new UiMirroring(tree, { namespace: RADAR.NAMESPACE });
  const dealsMirror = new UiMirroring(tree, { namespace: DEALS.NAMESPACE });
  const envoyMirror = new UiMirroring(tree, { namespace: ENVOY.NAMESPACE });

  const bridges = [
    ...(log ? [loggerBridge(tree, log)] : []),
    retentionBridge(tree, { nodeType: RADAR.NODE_TYPES.CANDIDATE, namespace: RADAR.NAMESPACE, keep: cfg.keep }),
    retentionBridge(tree, { nodeType: ENVOY.NODE_TYPES.TURN, namespace: ENVOY.NAMESPACE, keep: cfg.keep }),
  ];

  // Территория 2: Deals — единая точка правды по сделкам
  const deals = new Deals({ store, clock });
  const dealsByName = Object.fromEntries(deals.actions().map(spec => [spec.name, spec]));

  // Суженные полномочия для межтерриториальной передачи через двери Deals (П28, П46)
  const handoffDeal = async (payload, ctx) => {
    const res = await dealsByName['Deals.register'].call(payload, { actor: ctx?.actor || cfg.actor, trace: ctx?.trace });
    return res.ok ? { dealId: res.receipt.id } : { dealId: null, denied: res.detail };
  };
  const notifyDealStage = async ({ dealId, chatStage }, ctx) => {
    await dealsByName['Deals.advance'].call({ id: dealId, chatStage }, { actor: ctx?.actor || cfg.actor, trace: ctx?.trace });
  };

  // Территория 1: Radar — поиск, обогащение, скоринг
  const enrichPool = new ResourcePool({ nodeType: RADAR.NODE_TYPES.POOL, title: 'Слоты обогащения', size: cfg.radar.enrichSlots });
  const radarPolicy = { ...cfg.radar.policy };
  const radar = new Radar({
    clock,
    store,
    discoverySource,
    policy: radarPolicy,
    budgetMs: cfg.radar.budgetMs,
    keep: cfg.keep,
    resources: [enrichPool],
    processCandidate: new ProcessCandidate({
      stages: {
        discovered: new StartEnrich(),
        enriching: new EnrichProfile({ pool: enrichPool, source: discoverySource, clock, enrichMs: cfg.radar.enrichMs }),
        scoring: new ScoreCandidate({ policy: radarPolicy, handoffDeal }),
      },
    }),
  });

  // Территория 3: Envoy — диалоги, черновики ИИ, согласование менеджером, доставка
  const desk = new AnswerDesk();
  const outboundQueue = new OutboundQueue();
  let envoyRef = null;
  const envoy = new Envoy({
    clock,
    store,
    desk,
    outboundQueue,
    budgetMs: cfg.envoy.budgetMs,
    keep: cfg.keep,
    handleTurn: new HandleTurn({
      stages: {
        accumulating: new BatchInbox({ clock, batchMs: cfg.envoy.batchMs }),
        analyzing: new AnalyzeDraft({ llm, getPersona: () => envoyRef?.persona?.explain() || null }),
        awaiting_manager: new AwaitManager({ desk, clock, approvalWaitMs: cfg.envoy.approvalWaitMs }),
        delivering: new DeliverMessage({ messenger, outboundQueue, notifyDealStage }),
      },
    }),
  });
  envoyRef = envoy;

  const allActions = [...radar.actions(), ...deals.actions(), ...envoy.actions()];
  const actionsByName = Object.fromEntries(allActions.map(spec => [spec.name, spec]));
  const webhooks = {};
  if (telegramWebhook) {
    webhooks[telegramWebhook.path] = telegramWebhook.bind(async parsed => {
      const ctx = { actor: cfg.actor, trace: parsed.updateId ? `tg-${parsed.updateId}` : undefined };
      const chatId = parsed.chatId !== null && parsed.chatId !== undefined ? String(parsed.chatId) : null;
      let dealId = null;

      const found = await actionsByName['Deals.findActive'].call(
        { handle: parsed.handle, ...(chatId ? { chatId } : {}) },
        ctx,
      );
      if (found.ok && found.receipt.kind === 'Deal') {
        dealId = found.receipt.deal.id;
        if (chatId && found.receipt.deal.chatId !== chatId) {
          await actionsByName['Deals.linkChat'].call({ id: dealId, chatId }, ctx);
        }
      } else {
        const reg = await actionsByName['Deals.register'].call(
          { handle: parsed.handle, source: 'inbound', ...(chatId ? { chatId } : {}) },
          ctx,
        );
        if (reg.ok) dealId = reg.receipt.id;
      }

      return actionsByName['Envoy.receive'].call(
        { handle: parsed.handle, text: parsed.text, ...(dealId ? { dealId } : {}), ...(chatId ? { chatId } : {}) },
        ctx,
      );
    });
  }
  const webServer = new WebServer({
    port: cfg.port,
    host: cfg.host,
    publicDir: cfg.publicDir,
    actor: cfg.actor,
    resolveActor,
    webhooks,
    streams: {
      'ui-mirroring': mirroring,
      'mirror-radar': radarMirror,
      'mirror-deals': dealsMirror,
      'mirror-envoy': envoyMirror,
    },
    routes: routesFrom(allActions),
  });

  return {
    tree, mirroring, radarMirror, dealsMirror, envoyMirror, bridges,
    radar, deals, envoy, enrichPool, desk, outboundQueue,
    actions: actionsByName,
    webServer,
    store,
  };
}

function boot(system) {
  system.mirroring.attach();
  system.radarMirror.attach();
  system.dealsMirror.attach();
  system.envoyMirror.attach();
  system.bridges.forEach(bridge => bridge.attach());

  const app = system.tree.root({ nodeType: 'App', kind: 'entity', title: 'Influencer Gate' });
  app.syncState({ state: 'up' });

  const radarScope = system.tree.scope(RADAR.NAMESPACE).root({ nodeType: RADAR.NODE_TYPES.SCOPE, kind: 'entity', title: 'Radar' });
  radarScope.syncState({ state: 'accepting' });
  system.radar.open({ parentNode: radarScope });

  const dealsScope = system.tree.scope(DEALS.NAMESPACE).root({ nodeType: DEALS.NODE_TYPES.SCOPE, kind: 'entity', title: 'Deals' });
  dealsScope.syncState({ state: 'accepting' });
  system.deals.open({ parentNode: dealsScope });

  const envoyScope = system.tree.scope(ENVOY.NAMESPACE).root({ nodeType: ENVOY.NODE_TYPES.SCOPE, kind: 'entity', title: 'Envoy' });
  envoyScope.syncState({ state: 'accepting' });
  system.envoy.open({ parentNode: envoyScope });

  return { ...system, app, scopes: { radarScope, dealsScope, envoyScope } };
}

async function serve(system) {
  if (system.store?.init) await system.store.init();
  if (system.radar?.restore) await system.radar.restore();
  if (system.deals?.restore) await system.deals.restore();
  if (system.envoy?.restore) await system.envoy.restore();
  await system.webServer.start();
  return system;
}

async function shutdown(system) {
  const closing = Promise.all([
    system.radar.close(),
    system.envoy.close(),
    system.deals.close(),
  ]);
  await system.webServer.stop();
  await closing;
  system.scopes.radarScope.syncState({ state: 'closed' });
  system.scopes.dealsScope.syncState({ state: 'closed' });
  system.scopes.envoyScope.syncState({ state: 'closed' });
  system.app.syncState({ state: 'down' });
  [...system.bridges].reverse().forEach(bridge => bridge.detach());
  system.envoyMirror.detach();
  system.dealsMirror.detach();
  system.radarMirror.detach();
  system.mirroring.detach();
  if (system.store?.close) await system.store.close();
}

module.exports = { DECLARATION, ALL_RIGHTS, assemble, boot, serve, shutdown };
