// One small interface over Postgres: q(sql, params) -> rows, and tx(fn) for a transaction.
// Production uses DATABASE_URL (any Postgres). Local development and the tests use PGlite, Postgres compiled to WASM.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS rescuers (id SERIAL PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, verified BOOLEAN NOT NULL DEFAULT FALSE,
  carry_sen INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS pets (id TEXT PRIMARY KEY, rescuer_id INTEGER NOT NULL REFERENCES rescuers(id), data JSONB NOT NULL,
  risk REAL NOT NULL, goal_sen INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS intents (id TEXT PRIMARY KEY, secret TEXT NOT NULL, pet_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
  ip_hash TEXT NOT NULL, receipt_no TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS pledges (id SERIAL PRIMARY KEY, intent_id TEXT UNIQUE NOT NULL, pet_id TEXT NOT NULL, amount_sen INTEGER NOT NULL,
  net_sen INTEGER NOT NULL, platform_sen INTEGER NOT NULL, gateway_sen INTEGER NOT NULL, monthly BOOLEAN NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS receipts (id SERIAL PRIMARY KEY, pet_id TEXT NOT NULL, rescuer_id INTEGER NOT NULL, amount_sen INTEGER NOT NULL,
  category TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', image TEXT, status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), decided_at TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS payouts (id SERIAL PRIMARY KEY, receipt_id INTEGER UNIQUE NOT NULL, pet_id TEXT NOT NULL, rescuer_id INTEGER NOT NULL,
  amount_sen INTEGER NOT NULL, status TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS transfers (id SERIAL PRIMARY KEY, from_pet TEXT NOT NULL, to_pet TEXT, rescuer_id INTEGER NOT NULL,
  amount_sen INTEGER NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS events (id SERIAL PRIMARY KEY, ip_hash TEXT NOT NULL, kind TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS events_lookup ON events (ip_hash, kind, created_at);
CREATE INDEX IF NOT EXISTS pledges_pet ON pledges (pet_id);
`;

class NoDatabase extends Error {}
let ready;

function wrapPg(pool) {
  const rows = r => r.rows;
  return {
    q: (t, p) => pool.query(t, p).then(rows),
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const out = await fn({ q: (t, p) => c.query(t, p).then(rows) });
        await c.query("COMMIT"); return out;
      } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
    },
    exec: t => pool.query(t),
  };
}
function wrapLite(db) {
  const rows = r => r.rows;
  return {
    q: (t, p) => db.query(t, p).then(rows),
    tx: fn => db.transaction(t => fn({ q: (s, p) => t.query(s, p).then(rows) })),
    exec: t => db.exec(t),
  };
}

function getDb() {
  if (!ready) {
    ready = (async () => {
      let db;
      if (global.__LONGSTAY_PGLITE) db = wrapLite(global.__LONGSTAY_PGLITE);
      else if (process.env.DATABASE_URL) {
        const { Pool } = require("pg");
        db = wrapPg(new Pool({ connectionString: process.env.DATABASE_URL, max: 3, idleTimeoutMillis: 10000 }));
      } else throw new NoDatabase("no database configured");
      await db.exec(SCHEMA);
      return db;
    })();
    ready.catch(() => { ready = null; });
  }
  return ready;
}

module.exports = { getDb, NoDatabase, _reset: () => { ready = null; } };
