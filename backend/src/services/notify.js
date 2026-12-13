// Transactional outbox: notification rows are written in the SAME transaction as the business change,
// so a rolled-back change never sends a message and a committed one is never lost. A job dispatches them.
async function notify(db, userId, type, payload = {}) {
  await db.query('INSERT INTO notifications(user_id,type,payload) VALUES ($1,$2,$3)', [userId, type, JSON.stringify(payload)]);
}
module.exports = { notify };
