// world/store-memory.js — честная реализация контракта хранилища в памяти (для быстрых проб и сверки с Postgres, П42, П45)
function memoryStore() {
  const deals = new Map();
  const settings = new Map();
  const users = new Map();
  return {
    async init() {},
    async close() {},
    async saveDeal(snapshot) {
      deals.set(snapshot.id, JSON.parse(JSON.stringify(snapshot)));
    },
    async getDeal(id) {
      const found = deals.get(id);
      return found ? JSON.parse(JSON.stringify(found)) : null;
    },
    async listDeals() {
      return [...deals.values()].map(d => JSON.parse(JSON.stringify(d)));
    },
    async saveSetting(key, value) {
      settings.set(String(key), JSON.parse(JSON.stringify(value)));
    },
    async getSetting(key) {
      const found = settings.get(String(key));
      return found !== undefined ? JSON.parse(JSON.stringify(found)) : null;
    },
    async saveUser(snapshot) {
      users.set(snapshot.id, JSON.parse(JSON.stringify(snapshot)));
    },
    async listUsers() {
      return [...users.values()].map(u => JSON.parse(JSON.stringify(u)));
    },
  };
}

module.exports = { memoryStore };
