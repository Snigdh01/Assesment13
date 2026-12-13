const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate } = require('../middleware');
const { propertyLevel, isManager, unitContext, audit } = require('../authz');
const { paging, uuid, meta } = require('../util/http');
const { notify } = require('../services/notify');
const router = express.Router();
router.use(authenticate);

const TRANSITIONS = { open: ['assigned', 'cancelled'], assigned: ['in_progress', 'cancelled'], in_progress: ['resolved'], resolved: ['closed', 'in_progress'], closed: [], cancelled: [] };

router.post('/maintenance', validate(z.object({
  unit_id: uuid, title: z.string().trim().min(3).max(160), description: z.string().trim().min(5).max(4000),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
})), wrap(async (req, res) => {
  const b = req.body;
  const unit = await unitContext(b.unit_id);
  if (!unit) throw E.notFound('Unit not found');
  let leaseId = null;
  const lease = (await query(`SELECT id FROM leases WHERE unit_id=$1 AND tenant_id=$2 AND status='active'`, [b.unit_id, req.user.id])).rows[0];
  if (lease) leaseId = lease.id;
  else {
    const level = await propertyLevel(req.user, unit.property_id);
    if (!isManager(level)) throw E.notFound('Unit not found');     // not their unit: do not reveal it exists
  }
  const { rows } = await query('INSERT INTO maintenance_requests(unit_id,lease_id,requester_id,title,description,priority) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [b.unit_id, leaseId, req.user.id, b.title, b.description, b.priority]);
  await notify({ query }, unit.owner_id, 'maintenance.created', { requestId: rows[0].id, priority: b.priority });
  res.status(201).json({ data: rows[0] });
}));

router.get('/maintenance', validate(paging.extend({ status: z.enum(['open', 'assigned', 'in_progress', 'resolved', 'closed', 'cancelled']).optional() }), 'query'), wrap(async (req, res) => {
  const { page, pageSize, status } = req.query;
  const mgr = req.user.role === 'admin' ? 'TRUE'
    : `EXISTS (SELECT 1 FROM properties p WHERE p.id=u.property_id AND (p.owner_id=$1 OR EXISTS (SELECT 1 FROM property_staff s WHERE s.property_id=p.id AND s.user_id=$1)))`;
  const params = [req.user.id]; let where = `(m.requester_id=$1 OR m.assigned_to=$1 OR ${mgr})`;
  if (status) { params.push(status); where += ` AND m.status=$${params.length}`; }
  const from = 'FROM maintenance_requests m JOIN units u ON u.id=m.unit_id';
  const total = (await query(`SELECT count(*)::int n ${from} WHERE ${where}`, params)).rows[0].n;
  const { rows } = await query(`SELECT m.*, u.unit_number ${from} WHERE ${where} ORDER BY m.created_at DESC, m.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params);
  res.json({ data: rows, meta: meta(page, pageSize, total) });
}));

async function load(req, c) {
  const m = (await c.query('SELECT m.*, u.property_id FROM maintenance_requests m JOIN units u ON u.id=m.unit_id WHERE m.id=$1 FOR UPDATE OF m', [req.params.id])).rows[0];
  if (!m) throw E.notFound();
  const level = await propertyLevel(req.user, m.property_id, c);
  const rel = { requester: m.requester_id === req.user.id, assignee: m.assigned_to === req.user.id, manager: isManager(level), staff: !!level };
  if (!rel.requester && !rel.assignee && !rel.staff) throw E.notFound();
  return { m, rel };
}

router.post('/maintenance/:id/assign', validate(z.object({ assignee_id: uuid })), wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const { m, rel } = await load(req, c);
    if (!rel.manager) throw E.forbidden();
    if (!['open', 'assigned'].includes(m.status)) throw E.conflict('INVALID_STATE', `Cannot assign a request that is ${m.status}`);
    const fm = (await c.query(`SELECT 1 FROM property_staff WHERE property_id=$1 AND user_id=$2 AND staff_role='facility_manager'`, [m.property_id, req.body.assignee_id])).rows[0];
    if (!fm) throw E.badRequest('Assignee must be a facility manager of this property');
    const r = await c.query(`UPDATE maintenance_requests SET status='assigned', assigned_to=$2, updated_at=now() WHERE id=$1 RETURNING *`, [m.id, req.body.assignee_id]);
    await notify(c, req.body.assignee_id, 'maintenance.assigned', { requestId: m.id });
    await audit(c, req, 'maintenance.assign', 'maintenance', m.id, { assignee: req.body.assignee_id });
    return r.rows[0];
  });
  res.json({ data: out });
}));

router.post('/maintenance/:id/status', validate(z.object({ status: z.enum(['in_progress', 'resolved', 'closed', 'cancelled']), cost: z.number().min(0).max(10000000).optional() })), wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const { m, rel } = await load(req, c);
    const to = req.body.status;
    if (!TRANSITIONS[m.status].includes(to)) throw E.conflict('INVALID_STATE', `Cannot move from '${m.status}' to '${to}'`);
    const allowed = {
      in_progress: rel.assignee || rel.manager, resolved: rel.assignee || rel.manager,
      closed: rel.manager || rel.requester, cancelled: rel.manager || rel.requester,
    }[to];
    if (!allowed) throw E.forbidden();
    if (req.body.cost !== undefined && to !== 'resolved') throw E.badRequest('cost can only be recorded when resolving');
    const r = await c.query(`UPDATE maintenance_requests SET status=$2, cost=COALESCE($3,cost), updated_at=now() WHERE id=$1 RETURNING *`, [m.id, to, req.body.cost ?? null]);
    await notify(c, m.requester_id, `maintenance.${to}`, { requestId: m.id });
    await audit(c, req, 'maintenance.status', 'maintenance', m.id, { from: m.status, to });
    return r.rows[0];
  });
  res.json({ data: out });
}));
module.exports = router;
