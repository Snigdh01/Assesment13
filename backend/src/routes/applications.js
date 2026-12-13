const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate, requireRole } = require('../middleware');
const { requirePropertyManager, audit } = require('../authz');
const { paging, dateStr, meta } = require('../util/http');
const { leaseEnd } = require('../util/dates');
const { notify } = require('../services/notify');
const router = express.Router();
router.use(authenticate);

const appSchema = z.object({
  desired_start: dateStr, term_months: z.number().int().min(1).max(60),
  monthly_income: z.number().min(0).optional(), note: z.string().max(2000).optional(),
});

// Submit an application. Duplicate protection is layered: Idempotency-Key replay returns the original, and a partial unique index
// guarantees one live application per applicant per unit even under concurrent submits.
router.post('/listings/:id/applications', requireRole('prospective_tenant', 'active_tenant'), validate(appSchema), wrap(async (req, res) => {
  const idem = req.headers['idempotency-key'];
  if (idem !== undefined && !/^[\w.-]{8,100}$/.test(String(idem))) throw E.badRequest('Invalid Idempotency-Key');
  if (idem) {
    const prev = (await query('SELECT * FROM applications WHERE applicant_id=$1 AND idempotency_key=$2', [req.user.id, idem])).rows[0];
    if (prev) return res.status(200).json({ data: prev, replayed: true });
  }
  const l = (await query(`SELECT l.id, l.unit_id FROM listings l JOIN units u ON u.id=l.unit_id WHERE l.id=$1 AND l.status='published' AND u.status='vacant'`, [req.params.id])).rows[0];
  if (!l) throw E.notFound('Listing not found or no longer available');
  const b = req.body;
  try {
    const { rows } = await query(
      `INSERT INTO applications(listing_id,unit_id,applicant_id,desired_start,term_months,monthly_income,note,idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [l.id, l.unit_id, req.user.id, b.desired_start, b.term_months, b.monthly_income, b.note, idem || null]);
    res.status(201).json({ data: rows[0] });
  } catch (e) {
    if (e.code === '23505' && /applications_one_live/.test(e.constraint || '')) throw E.conflict('DUPLICATE_APPLICATION', 'You already have an active application for this unit');
    throw e;
  }
}));

router.get('/applications', validate(paging.extend({ status: z.enum(['submitted', 'approved', 'rejected', 'withdrawn', 'converted']).optional() }), 'query'), wrap(async (req, res) => {
  const { page, pageSize, status } = req.query;
  const mgr = req.user.role === 'admin' ? 'TRUE'
    : `EXISTS (SELECT 1 FROM properties p WHERE p.id=u.property_id AND (p.owner_id=$1 OR EXISTS (SELECT 1 FROM property_staff s WHERE s.property_id=p.id AND s.user_id=$1 AND s.staff_role='broker')))`;
  const params = [req.user.id]; let where = `(a.applicant_id=$1 OR ${mgr})`;
  if (status) { params.push(status); where += ` AND a.status=$${params.length}`; }
  const from = 'FROM applications a JOIN units u ON u.id=a.unit_id JOIN users ap ON ap.id=a.applicant_id';
  const total = (await query(`SELECT count(*)::int n ${from} WHERE ${where}`, params)).rows[0].n;
  const { rows } = await query(`SELECT a.*, u.unit_number, ap.name AS applicant_name ${from} WHERE ${where} ORDER BY a.created_at DESC, a.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params);
  res.json({ data: rows, meta: meta(page, pageSize, total) });
}));

router.post('/applications/:id/withdraw', wrap(async (req, res) => {
  const { rows } = await query(`UPDATE applications SET status='withdrawn' WHERE id=$1 AND applicant_id=$2 AND status='submitted' RETURNING *`, [req.params.id, req.user.id]);
  if (!rows[0]) throw E.conflict('INVALID_STATE', 'Only your own submitted applications can be withdrawn');
  res.json({ data: rows[0] });
}));

// Approve/reject. Approval does NOT create a tenancy: it creates a DRAFT lease that still needs signature + activation.
router.post('/applications/:id/review', validate(z.object({
  decision: z.enum(['approve', 'reject']), monthly_rent: z.number().positive().optional(), deposit_amount: z.number().min(0).optional(),
})), wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const a = (await c.query('SELECT a.*, u.property_id, u.monthly_rent AS unit_rent FROM applications a JOIN units u ON u.id=a.unit_id WHERE a.id=$1 FOR UPDATE OF a', [req.params.id])).rows[0];
    if (!a) throw E.notFound();
    const level = await requirePropertyManager(req.user, a.property_id, c);
    if (a.status !== 'submitted') throw E.conflict('INVALID_STATE', `Application is already ${a.status}`);
    if (req.body.decision === 'reject') {
      const r = await c.query(`UPDATE applications SET status='rejected', reviewed_by=$2, reviewed_at=now() WHERE id=$1 RETURNING *`, [a.id, req.user.id]);
      await notify(c, a.applicant_id, 'application.rejected', { applicationId: a.id });
      await audit(c, req, 'application.reject', 'application', a.id, { level });
      return { application: r.rows[0] };
    }
    // serialize all approvals for this unit, then re-check availability against live lease state
    await c.query('SELECT id FROM units WHERE id=$1 FOR UPDATE', [a.unit_id]);
    const end = leaseEnd(a.desired_start, a.term_months);
    const clash = (await c.query(
      `SELECT 1 FROM leases WHERE unit_id=$1 AND status IN ('active','pending_signature','draft') AND daterange(start_date,end_date,'[]') && daterange($2::date,$3::date,'[]') LIMIT 1`,
      [a.unit_id, a.desired_start, end])).rows[0];
    if (clash) throw E.conflict('LEASE_OVERLAP', 'Another lease or approved application already covers these dates for this unit');
    const rent = req.body.monthly_rent || a.unit_rent;
    const deposit = req.body.deposit_amount !== undefined ? req.body.deposit_amount : rent;
    const lease = (await c.query(
      `INSERT INTO leases(unit_id,application_id,tenant_id,start_date,term_months,end_date,monthly_rent,deposit_amount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [a.unit_id, a.id, a.applicant_id, a.desired_start, a.term_months, end, rent, deposit])).rows[0];
    await c.query('INSERT INTO deposits(lease_id,amount) VALUES ($1,$2)', [lease.id, deposit]);
    const r = await c.query(`UPDATE applications SET status='approved', reviewed_by=$2, reviewed_at=now() WHERE id=$1 RETURNING *`, [a.id, req.user.id]);
    await notify(c, a.applicant_id, 'application.approved', { applicationId: a.id, leaseId: lease.id });
    await audit(c, req, 'application.approve', 'application', a.id, { leaseId: lease.id });
    return { application: r.rows[0], lease };
  });
  res.json({ data: out });
}));

module.exports = router;
