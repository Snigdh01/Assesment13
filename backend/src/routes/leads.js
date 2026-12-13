const express = require('express');
const { z } = require('zod');
const { query } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate, requireRole } = require('../middleware');
const { propertyLevel, requirePropertyManager, isManager } = require('../authz');
const { paging, meta } = require('../util/http');
const { notify } = require('../services/notify');
const router = express.Router();
router.use(authenticate);

const TENANT_ROLES = ['prospective_tenant', 'active_tenant'];
async function openListing(id) {
  const { rows } = await query(`SELECT l.id, l.status, u.property_id, p.owner_id FROM listings l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id WHERE l.id=$1 AND l.status='published'`, [id]);
  if (!rows[0]) throw E.notFound('Listing not found');
  return rows[0];
}

// ---------- Inquiries ----------
router.post('/listings/:id/inquiries', requireRole(...TENANT_ROLES), validate(z.object({ message: z.string().trim().min(5).max(2000) })), wrap(async (req, res) => {
  const l = await openListing(req.params.id);
  const { rows } = await query('INSERT INTO inquiries(listing_id,prospect_id,message) VALUES ($1,$2,$3) RETURNING *', [l.id, req.user.id, req.body.message]);
  await notify({ query }, l.owner_id, 'inquiry.received', { inquiryId: rows[0].id });
  res.status(201).json({ data: rows[0] });
}));

async function scopedList(req, res, table, extraCols) {
  const { page, pageSize } = req.query;
  const mgr = req.user.role === 'admin' ? 'TRUE'
    : `EXISTS (SELECT 1 FROM properties p WHERE p.id=u.property_id AND (p.owner_id=$1 OR EXISTS (SELECT 1 FROM property_staff s WHERE s.property_id=p.id AND s.user_id=$1 AND s.staff_role='broker')))`;
  const where = `(t.prospect_id=$1 OR ${mgr})`;
  const from = `FROM ${table} t JOIN listings l ON l.id=t.listing_id JOIN units u ON u.id=l.unit_id`;
  const params = [req.user.id];
  const total = (await query(`SELECT count(*)::int n ${from} WHERE ${where}`, params)).rows[0].n;
  const { rows } = await query(`SELECT t.*, ${extraCols} ${from} WHERE ${where} ORDER BY t.created_at DESC, t.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params);
  res.json({ data: rows, meta: meta(page, pageSize, total) });
}
router.get('/inquiries', validate(paging, 'query'), wrap((req, res) => scopedList(req, res, 'inquiries', 'l.title AS listing_title, u.unit_number')));

router.patch('/inquiries/:id', validate(z.object({ status: z.enum(['contacted', 'closed']) })), wrap(async (req, res) => {
  const r = (await query('SELECT i.id, u.property_id FROM inquiries i JOIN listings l ON l.id=i.listing_id JOIN units u ON u.id=l.unit_id WHERE i.id=$1', [req.params.id])).rows[0];
  if (!r) throw E.notFound();
  await requirePropertyManager(req.user, r.property_id);
  const { rows } = await query('UPDATE inquiries SET status=$2 WHERE id=$1 RETURNING *', [r.id, req.body.status]);
  res.json({ data: rows[0] });
}));

// ---------- Site visits ----------
const visitSchema = z.object({ scheduled_at: z.string().datetime({ offset: true }).refine((s) => new Date(s) > new Date(), 'must be in the future') });
router.post('/listings/:id/visits', requireRole(...TENANT_ROLES), validate(visitSchema), wrap(async (req, res) => {
  const l = await openListing(req.params.id);
  // unique partial index rejects a double-booked slot even under concurrent requests (-> 409 DUPLICATE)
  const { rows } = await query('INSERT INTO visits(listing_id,prospect_id,scheduled_at) VALUES ($1,$2,$3) RETURNING *', [l.id, req.user.id, req.body.scheduled_at]);
  await notify({ query }, l.owner_id, 'visit.requested', { visitId: rows[0].id });
  res.status(201).json({ data: rows[0] });
}));
router.get('/visits', validate(paging, 'query'), wrap((req, res) => scopedList(req, res, 'visits', 'l.title AS listing_title, u.unit_number')));

router.patch('/visits/:id', validate(z.object({ status: z.enum(['confirmed', 'cancelled', 'completed']) })), wrap(async (req, res) => {
  const v = (await query('SELECT v.*, u.property_id FROM visits v JOIN listings l ON l.id=v.listing_id JOIN units u ON u.id=l.unit_id WHERE v.id=$1', [req.params.id])).rows[0];
  if (!v) throw E.notFound();
  const level = await propertyLevel(req.user, v.property_id);
  const own = v.prospect_id === req.user.id;
  if (!own && !isManager(level)) throw E.notFound();
  if (own && !isManager(level) && req.body.status !== 'cancelled') throw E.forbidden('Prospects may only cancel their own visits');
  if (['cancelled', 'completed'].includes(v.status)) throw E.conflict('INVALID_STATE', `Visit is already ${v.status}`);
  const { rows } = await query('UPDATE visits SET status=$2 WHERE id=$1 RETURNING *', [v.id, req.body.status]);
  await notify({ query }, v.prospect_id, `visit.${req.body.status}`, { visitId: v.id });
  res.json({ data: rows[0] });
}));

module.exports = router;
