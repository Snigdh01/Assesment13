const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate } = require('../middleware');
const { leaseAccess, isManager, audit } = require('../authz');
const { paging, meta } = require('../util/http');
const { leaseEnd, addDays, buildRentSchedule, cents } = require('../util/dates');
const { notify } = require('../services/notify');
const esign = require('../integrations/esign');
const router = express.Router();
router.use(authenticate);

router.get('/leases', validate(paging.extend({ status: z.enum(['draft', 'pending_signature', 'active', 'terminated', 'expired']).optional() }), 'query'), wrap(async (req, res) => {
  const { page, pageSize, status } = req.query;
  const mgr = req.user.role === 'admin' ? 'TRUE'
    : `EXISTS (SELECT 1 FROM properties p WHERE p.id=u.property_id AND (p.owner_id=$1 OR EXISTS (SELECT 1 FROM property_staff s WHERE s.property_id=p.id AND s.user_id=$1 AND s.staff_role='broker')))`;
  const params = [req.user.id]; let where = `(l.tenant_id=$1 OR ${mgr})`;
  if (status) { params.push(status); where += ` AND l.status=$${params.length}`; }
  const from = 'FROM leases l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id JOIN users t ON t.id=l.tenant_id';
  const total = (await query(`SELECT count(*)::int n ${from} WHERE ${where}`, params)).rows[0].n;
  const { rows } = await query(
    `SELECT l.*, u.unit_number, p.name AS property_name, t.name AS tenant_name,
       (SELECT count(*)::int FROM rent_schedule r WHERE r.lease_id=l.id AND r.status='overdue') AS overdue_count ${from}
      WHERE ${where} ORDER BY l.created_at DESC, l.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params);
  res.json({ data: rows, meta: meta(page, pageSize, total) });
}));

router.get('/leases/:id', wrap(async (req, res) => {
  const { lease, level } = await leaseAccess(req.user, req.params.id);
  const occupants = (await query('SELECT id,full_name,relationship FROM lease_occupants WHERE lease_id=$1', [lease.id])).rows;
  const deposit = (await query('SELECT * FROM deposits WHERE lease_id=$1', [lease.id])).rows[0];
  res.json({ data: { ...lease, occupants, deposit, access_level: level } });
}));

router.post('/leases/:id/occupants', validate(z.object({ full_name: z.string().trim().min(1).max(120), relationship: z.string().max(60).optional() })), wrap(async (req, res) => {
  const { lease } = await leaseAccess(req.user, req.params.id);
  if (!['draft', 'pending_signature', 'active'].includes(lease.status)) throw E.conflict('INVALID_STATE', 'Lease is closed');
  const { rows } = await query('INSERT INTO lease_occupants(lease_id,full_name,relationship) VALUES ($1,$2,$3) RETURNING *', [lease.id, req.body.full_name, req.body.relationship]);
  res.status(201).json({ data: rows[0] });
}));

async function managerLease(req, db) {
  const { lease, level } = await leaseAccess(req.user, req.params.id, db);
  if (!isManager(level)) throw E.forbidden();
  return lease;
}

// draft -> pending_signature (sandbox envelope; NOT legally binding)
router.post('/leases/:id/send-for-signature', wrap(async (req, res) => {
  const lease = await managerLease(req);
  if (lease.status !== 'draft') throw E.conflict('INVALID_STATE', `Lease is ${lease.status}; only drafts can be sent for signature`);
  const env = await esign.createEnvelope(lease);
  const { rows } = await query(`UPDATE leases SET status='pending_signature', esign_envelope_id=$2 WHERE id=$1 AND status='draft' RETURNING *`, [lease.id, env.envelopeId]);
  if (!rows[0]) throw E.conflict('INVALID_STATE', 'Lease changed concurrently');
  await notify({ query }, lease.tenant_id, 'lease.signature_requested', { leaseId: lease.id });
  await audit({ query }, req, 'lease.send_for_signature', 'lease', lease.id, { envelope: env.envelopeId, sandbox: true });
  res.json({ data: rows[0], sandbox: true });
}));

// Activation = the moment a tenancy becomes real. Requires: approved application (lease exists only via approval), signature complete,
// deposit held. The DB exclusion constraint is the last line of defence against overlapping active leases.
router.post('/leases/:id/activate', wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const pre = await managerLease(req, c);
    await c.query('SELECT id FROM units WHERE id=$1 FOR UPDATE', [pre.unit_id]);            // serialize per unit
    const lease = (await c.query('SELECT * FROM leases WHERE id=$1 FOR UPDATE', [pre.id])).rows[0];
    if (lease.status === 'active') return { lease, alreadyActive: true };                    // idempotent retry
    if (lease.status !== 'pending_signature') throw E.conflict('INVALID_STATE', `Lease is ${lease.status}; it must be pending_signature`);
    if (!lease.signed_at) throw E.conflict('NOT_SIGNED', 'Lease has not been signed yet');
    const dep = (await c.query('SELECT * FROM deposits WHERE lease_id=$1', [lease.id])).rows[0];
    if (lease.deposit_amount > 0 && (!dep || dep.status !== 'held')) throw E.conflict('DEPOSIT_REQUIRED', 'Security deposit has not been received');
    const a = lease.application_id && (await c.query('SELECT status FROM applications WHERE id=$1 FOR UPDATE', [lease.application_id])).rows[0];
    if (lease.application_id && a.status !== 'approved') throw E.conflict('NOT_APPROVED', 'Application is not approved');
    // a renewal activates only if the lease it renews is still in place
    const r = await c.query(`UPDATE leases SET status='active', activated_at=now() WHERE id=$1 RETURNING *`, [lease.id]);   // may raise 23P01 -> 409 LEASE_OVERLAP
    for (const row of buildRentSchedule(lease.start_date, lease.term_months, lease.monthly_rent))
      await c.query('INSERT INTO rent_schedule(lease_id,due_date,amount_due) VALUES ($1,$2,$3)', [lease.id, row.due_date, row.amount_due]);
    await c.query(`UPDATE units SET status='occupied' WHERE id=$1 AND $2::date <= current_date`, [lease.unit_id, lease.start_date]);
    // the unit is now taken: close its open listing(s) so they cannot silently re-appear later (root cause of the 'incorrect availability' incident class)
    const closed = await c.query(`UPDATE listings SET status='closed' WHERE unit_id=$1 AND status IN ('draft','published') RETURNING id, status`, [lease.unit_id]);
    for (const l of closed.rows) await c.query(`INSERT INTO listing_history(listing_id,from_status,to_status,changed_by) VALUES ($1,'published','closed',$2)`, [l.id, req.user.id]);
    if (lease.application_id) await c.query(`UPDATE applications SET status='converted' WHERE id=$1`, [lease.application_id]);
    await c.query(`UPDATE users SET role='active_tenant' WHERE id=$1 AND role='prospective_tenant'`, [lease.tenant_id]);
    await notify(c, lease.tenant_id, 'lease.activated', { leaseId: lease.id });
    await audit(c, req, 'lease.activate', 'lease', lease.id);
    return { lease: r.rows[0] };
  });
  res.json({ data: out.lease, alreadyActive: !!out.alreadyActive });
}));

// Renewal: creates a new DRAFT lease starting the day after the current one ends. It goes through the same signature/activation gates.
router.post('/leases/:id/renew', validate(z.object({ term_months: z.number().int().min(1).max(60), monthly_rent: z.number().positive().optional() })), wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const cur = await managerLease(req, c);
    await c.query('SELECT id FROM units WHERE id=$1 FOR UPDATE', [cur.unit_id]);
    if (cur.status !== 'active') throw E.conflict('INVALID_STATE', 'Only active leases can be renewed');
    const dup = (await c.query(`SELECT id FROM leases WHERE renewed_from=$1 AND status IN ('draft','pending_signature','active')`, [cur.id])).rows[0];
    if (dup) throw E.conflict('RENEWAL_EXISTS', 'A renewal already exists for this lease', { leaseId: dup.id });
    const start = addDays(cur.end_date, 1), rent = req.body.monthly_rent || cur.monthly_rent;
    const n = (await c.query(
      `INSERT INTO leases(unit_id,renewed_from,tenant_id,start_date,term_months,end_date,monthly_rent,deposit_amount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [cur.unit_id, cur.id, cur.tenant_id, start, req.body.term_months, leaseEnd(start, req.body.term_months), rent, 0])).rows[0];
    await c.query(`INSERT INTO deposits(lease_id,amount,status) VALUES ($1,0,'held')`, [n.id]);   // existing deposit carries over; renewal has none of its own
    await audit(c, req, 'lease.renew', 'lease', n.id, { from: cur.id });
    return n;
  });
  res.status(201).json({ data: out });
}));

router.post('/leases/:id/terminate', wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const pre = await managerLease(req, c);
    await c.query('SELECT id FROM units WHERE id=$1 FOR UPDATE', [pre.unit_id]);
    const l = (await c.query('SELECT * FROM leases WHERE id=$1 FOR UPDATE', [pre.id])).rows[0];
    if (l.status !== 'active') throw E.conflict('INVALID_STATE', 'Only active leases can be terminated');
    const r = await c.query(`UPDATE leases SET status='terminated', terminated_at=now() WHERE id=$1 RETURNING *`, [l.id]);
    await c.query(`UPDATE rent_schedule SET status='cancelled' WHERE lease_id=$1 AND status IN ('pending','overdue') AND paid_amount=0 AND due_date > current_date`, [l.id]);
    await c.query(`UPDATE units SET status='vacant' WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM leases WHERE unit_id=$1 AND status='active')`, [l.unit_id]);
    await audit(c, req, 'lease.terminate', 'lease', l.id);
    return r.rows[0];
  });
  res.json({ data: out });
}));

router.get('/leases/:id/rent-schedule', wrap(async (req, res) => {
  const { lease } = await leaseAccess(req.user, req.params.id);
  const { rows } = await query('SELECT * FROM rent_schedule WHERE lease_id=$1 ORDER BY due_date', [lease.id]);
  res.json({ data: rows, summary: { total_due: rows.reduce((s, r) => s + r.amount_due, 0), total_paid: rows.reduce((s, r) => s + r.paid_amount, 0), overdue: rows.filter((r) => r.status === 'overdue').length } });
}));

router.get('/leases/:id/deposit', wrap(async (req, res) => {
  const { lease } = await leaseAccess(req.user, req.params.id);
  res.json({ data: (await query('SELECT * FROM deposits WHERE lease_id=$1', [lease.id])).rows[0] });
}));

// Deposit settlement: refund + deductions must account for exactly the held amount (integer-cents arithmetic).
router.post('/leases/:id/deposit/settle', validate(z.object({
  refund_amount: z.number().min(0),
  deductions: z.array(z.object({ reason: z.string().trim().min(1).max(200), amount: z.number().positive() })).max(20).default([]),
})), wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const lease = await managerLease(req, c);
    if (lease.status === 'active' || lease.status === 'draft' || lease.status === 'pending_signature') throw E.conflict('INVALID_STATE', 'Deposit can only be settled after the lease has ended');
    const d = (await c.query('SELECT * FROM deposits WHERE lease_id=$1 FOR UPDATE', [lease.id])).rows[0];
    if (!d || d.status !== 'held') throw E.conflict('INVALID_STATE', 'Deposit is not in held status');
    const ded = req.body.deductions.reduce((s, x) => s + cents(x.amount), 0);
    if (cents(req.body.refund_amount) + ded !== cents(d.amount)) throw E.validation([{ field: 'refund_amount', message: 'refund plus deductions must equal the held deposit' }]);
    const status = cents(req.body.refund_amount) === 0 ? 'forfeited' : ded === 0 ? 'refunded' : 'partially_refunded';
    const r = await c.query(`UPDATE deposits SET status=$2, refunded_amount=$3, deductions=$4, settled_at=now() WHERE id=$1 RETURNING *`, [d.id, status, req.body.refund_amount, JSON.stringify(req.body.deductions)]);
    await notify(c, lease.tenant_id, 'deposit.settled', { leaseId: lease.id, status });
    await audit(c, req, 'deposit.settle', 'deposit', d.id, { status });
    return r.rows[0];
  });
  res.json({ data: out });
}));

// Abandon a not-yet-active lease (frees the dates for other applicants).
router.post('/leases/:id/cancel', wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const pre = await managerLease(req, c);
    const l = (await c.query('SELECT * FROM leases WHERE id=$1 FOR UPDATE', [pre.id])).rows[0];
    if (!['draft', 'pending_signature'].includes(l.status)) throw E.conflict('INVALID_STATE', 'Only draft or pending-signature leases can be cancelled');
    const r = await c.query(`UPDATE leases SET status='terminated', terminated_at=now() WHERE id=$1 RETURNING *`, [l.id]);
    if (l.application_id) await c.query(`UPDATE applications SET status='withdrawn' WHERE id=$1 AND status='approved'`, [l.application_id]);
    await audit(c, req, 'lease.cancel', 'lease', l.id);
    return r.rows[0];
  });
  res.json({ data: out });
}));

module.exports = router;
