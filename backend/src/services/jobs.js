const { query, tx } = require('../db');
const logger = require('../logger');
const { today } = require('../util/dates');

// Retry-safe runner: exponential backoff; exhausted jobs are recorded in failed_jobs for controlled recovery.
async function runJob(name, fn, { retries = 3, baseDelayMs = 200 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try { const r = await fn(); logger.info('job ok', { job: name, attempt, result: r }); return r; }
    catch (e) {
      lastErr = e;
      logger.warn('job attempt failed', { job: name, attempt, error: e.message });
      if (attempt < retries) await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** (attempt - 1)));
    }
  }
  await query('INSERT INTO failed_jobs(job_name,error,attempts) VALUES ($1,$2,$3)', [name, String(lastErr.message).slice(0, 500), retries]);
  return { failed: true };
}

// Idempotent: re-running for the same date changes nothing further.
async function markOverdueRent(asOf = today()) {
  const { rowCount } = await query(
    `UPDATE rent_schedule rs SET status='overdue'
       FROM leases l
      WHERE rs.lease_id=l.id AND l.status='active' AND rs.due_date < $1 AND rs.status IN ('pending','partial')`, [asOf]);
  return { markedOverdue: rowCount };
}
async function expireLeases(asOf = today()) {
  return tx(async (c) => {
    const { rows } = await c.query(`UPDATE leases SET status='expired' WHERE status='active' AND end_date < $1 RETURNING id, unit_id, tenant_id`, [asOf]);
    for (const l of rows) {
      // unit only becomes vacant if no other active lease covers it
      await c.query(`UPDATE units SET status='vacant' WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM leases WHERE unit_id=$1 AND status='active')`, [l.unit_id]);
      await c.query(`UPDATE rent_schedule SET status='cancelled' WHERE lease_id=$1 AND status='pending'`, [l.id]);
    }
    return { expired: rows.length };
  });
}
// Dispatch outbox. "Delivery" is a logged sandbox send; FOR UPDATE SKIP LOCKED lets several workers run safely.
async function dispatchNotifications(limit = 50) {
  return tx(async (c) => {
    const { rows } = await c.query(`SELECT id,user_id,type FROM notifications WHERE status='pending' ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`, [limit]);
    for (const n of rows) {
      logger.info('notification sent (sandbox)', { notificationId: n.id, userId: n.user_id, type: n.type });
      await c.query(`UPDATE notifications SET status='sent', sent_at=now(), attempts=attempts+1 WHERE id=$1`, [n.id]);
    }
    return { sent: rows.length };
  });
}
module.exports = { runJob, markOverdueRent, expireLeases, dispatchNotifications };
