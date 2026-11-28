// frame/bridge.js — опорный код из process-tree-ui-canon.md, раздел 7
class Bridge {
  constructor(tree, onEvent) { Object.assign(this, { tree, onEvent, off: null }); }
  attach() { if (!this.off) this.off = this.tree.subscribe(this.onEvent); return this; }
  detach() { if (this.off) this.off(); this.off = null; return this; }
}

function loggerBridge(tree, sink) {
  return new Bridge(tree, event => {
    try { sink.log(`[${event.timestamp}] ${event.action} ${event.node.nodeId} (${event.node.status})`); }
    catch (_) { /* мост обязан ловить свои ошибки сам (process-tree-ui-canon §14) */ }
  });
}

function retentionBridge(tree, { nodeType, namespace = null, keep = 20 }) {
  const finished = [];
  return new Bridge(tree, event => {
    try {
      const { node, action } = event;
      if (action === 'forgotten') return;
      if (node.nodeType !== nodeType) return;
      if (namespace && node.namespace !== namespace) return;
      if (!tree.isTerminal(node.status, node.namespace)) return;
      if (finished.includes(node.nodeId)) return;
      finished.push(node.nodeId);
      while (finished.length > keep) tree.forget(finished.shift());
    } catch (_) { /* мост обязан ловить свои ошибки сам */ }
  });
}

module.exports = { Bridge, loggerBridge, retentionBridge };
