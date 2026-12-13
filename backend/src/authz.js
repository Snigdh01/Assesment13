// Resource-level authorization. Role alone is never enough: ownership / assignment / lease relationship is verified per request.
const { query } = require('./db');
const { E } = require('./errors');
const MANAGER = ['admin', 'owner', 'broker'];
const isManager = (level) => MANAGER.includes(level);

async function propertyLevel(user, propertyId, db = { query }) {
  if (user.role === 'admin') return 'admin';
  const { rows } = await db.query(
    `SELECT p.owner_id, (SELECT staff_role FROM property_staff WHERE property_id=p.id AND user_id=$2) AS staff FROM properties p WHERE p.id=$1`,
    [propertyId, user.id]);
  if (!rows[0]) return null;
  if (rows[0].owner_id === user.id) return 'owner';
  return rows[0].staff || null;
}
// Returns level or throws 404 (hide existence from users with no relationship) / 403 (related but not allowed).
async function requirePropertyManager(user, propertyId, db) {
  const level = await propertyLevel(user, propertyId, db);
  if (!level) throw E.notFound();
  if (!isManager(level)) throw E.forbidden();
  return level;
}
async function unitContext(unitId, db = { query }) {
  const { rows } = await db.query(`SELECT u.*, p.owner_id FROM units u JOIN properties p ON p.id=u.property_id WHERE u.id=$1`, [unitId]);
  return rows[0] || null;
}
async function leaseContext(leaseId, db = { query }) {
  const { rows } = await db.query(
    `SELECT l.*, u.property_id, u.unit_number FROM leases l JOIN units u ON u.id=l.unit_id WHERE l.id=$1`, [leaseId]);
  return rows[0] || null;
}
// Lease visible to: its tenant, or managers of the property.
async function leaseAccess(user, leaseId, db) {
  const lease = await leaseContext(leaseId, db);
  if (!lease) throw E.notFound();
  if (lease.tenant_id === user.id) return { lease, level: 'tenant' };
  const level = await propertyLevel(user, lease.property_id, db);
  if (!isManager(level)) throw E.notFound();
  return { lease, level };
}
async function audit(db, req, action, entity, entityId, detail = {}) {
  await db.query('INSERT INTO audit_log(actor_id,action,entity,entity_id,detail,request_id) VALUES ($1,$2,$3,$4,$5,$6)',
    [req.user ? req.user.id : null, action, entity, String(entityId), JSON.stringify(detail), req.id]);
}
module.exports = { MANAGER, isManager, propertyLevel, requirePropertyManager, unitContext, leaseContext, leaseAccess, audit };
