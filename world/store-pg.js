// world/store-pg.js — тонкий адаптер PostgreSQL (контракт идентичен world/store-memory.js, П34, П45)
function pgStore({ connectionString, pool: customPool = null }) {
  let pool = customPool;
  if (!pool) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString });
  }
  return {
    async init() {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS deals (
          id TEXT PRIMARY KEY,
          handle TEXT NOT NULL,
          state TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          snapshot JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_deals_handle ON deals (handle);
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          snapshot JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
    },
    async close() { await pool.end(); },
    async saveDeal(snapshot) {
      await pool.query(
        `INSERT INTO deals (id, handle, state, version, snapshot, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET
           handle = EXCLUDED.handle,
           state = EXCLUDED.state,
           version = EXCLUDED.version,
           snapshot = EXCLUDED.snapshot,
           updated_at = NOW()`,
        [snapshot.id, snapshot.handle, snapshot.state, snapshot.version, JSON.stringify(snapshot)],
      );
    },
    async getDeal(id) {
      const res = await pool.query('SELECT snapshot FROM deals WHERE id = $1', [id]);
      return res.rows[0]?.snapshot || null;
    },
    async listDeals() {
      const res = await pool.query('SELECT snapshot FROM deals ORDER BY updated_at DESC');
      return res.rows.map(r => r.snapshot);
    },
    async saveSetting(key, value) {
      await pool.query(
        `INSERT INTO settings (key, value, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET
           value = EXCLUDED.value,
           updated_at = NOW()`,
        [String(key), JSON.stringify(value)],
      );
    },
    async getSetting(key) {
      const res = await pool.query('SELECT value FROM settings WHERE key = $1', [String(key)]);
      return res.rows[0]?.value ?? null;
    },
    async saveUser(snapshot) {
      await pool.query(
        `INSERT INTO users (id, email, snapshot, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET
           email = EXCLUDED.email,
           snapshot = EXCLUDED.snapshot,
           updated_at = NOW()`,
        [snapshot.id, snapshot.email, JSON.stringify(snapshot)],
      );
    },
    async listUsers() {
      const res = await pool.query('SELECT snapshot FROM users ORDER BY id ASC');
      return res.rows.map(r => r.snapshot);
    },
  };
}

module.exports = { pgStore };
