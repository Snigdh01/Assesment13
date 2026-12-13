const fs = require('fs');
const path = require('path');
const { pool } = require('../src/db');
(async () => {
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(727001)');   // one migrator at a time
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const dir = path.join(__dirname, '..', 'migrations');
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await c.query('BEGIN');
      try { await c.query(fs.readFileSync(path.join(dir, f), 'utf8')); await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]); await c.query('COMMIT'); console.log('applied', f); }
      catch (e) { await c.query('ROLLBACK'); throw e; }
    }
    console.log('migrations up to date');
  } finally { await c.query('SELECT pg_advisory_unlock(727001)').catch(() => {}); c.release(); await pool.end(); }
})().catch((e) => { console.error(e); process.exit(1); });
