const { Pool, types } = require('pg');
const config = require('./config');
types.setTypeParser(1082, (v) => v);            // DATE -> 'YYYY-MM-DD' string (no timezone shifts)
types.setTypeParser(1700, (v) => Number(v));    // NUMERIC -> number (2dp money; arithmetic in cents where it matters)
const pool = new Pool({ connectionString: config.databaseUrl, max: 10, idleTimeoutMillis: 10000 });
pool.on('error', (e) => require('./logger').error('pg pool error', { error: e.message }));
const query = (text, params) => pool.query(text, params);
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}
module.exports = { pool, query, tx };
