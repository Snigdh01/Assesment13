const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { query } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate, requireRole } = require('../middleware');
const { audit } = require('../authz');
const { paging, meta } = require('../util/http');
const { runJob, markOverdueRent, expireLeases, dispatchNotifications } = require('../services/jobs');
const router = express.Router();
router.use(authenticate, requireRole('admin'));

const JOBS = { 'mark-overdue': () => markOverdueRent(), 'expire-leases': () => expireLeases(), 'dispatch-notifications': () => dispatchNotifications() };

router.post('/admin/users', validate(z.object({
  email: z.string().email().transform((s) => s.toLowerCase()), password: z.string().min(10).max(128), name: z.string().trim().min(1).max(120),
  role: z.enum(['owner', 'broker', 'prospective_tenant', 'active_tenant', 'facility_manager', 'admin']),
})), wrap(async (req, res) => {
  const { rows } = await query('INSERT INTO users(email,password_hash,name,role) VALUES ($1,$2,$3,$4) RETURNING id,email,name,role', [req.body.email, await bcrypt.hash(req.body.password, 10), req.body.name, req.body.role]);
  await audit({ query }, req, 'user.create', 'user', rows[0].id, { role: req.body.role });
  res.status(201).json({ data: rows[0] });
}));
router.get('/admin/users', validate(paging, 'query'), wrap(async (req, res) => {
  const { page, pageSize } = req.query;
  const total = (await query('SELECT count(*)::int n FROM users')).rows[0].n;
  const { rows } = await query(`SELECT id,email,name,role,is_active,created_at FROM users ORDER BY created_at, id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`);
  res.json({ data: rows, meta: meta(page, pageSize, total) });
}));

router.post('/admin/jobs/:name', wrap(async (req, res) => {
  const job = JOBS[req.params.name];
  if (!job) throw E.notFound('Unknown job');
  res.json({ data: await runJob(req.params.name, job, { retries: 3, baseDelayMs: 50 }) });
}));
router.get('/admin/failed-jobs', wrap(async (_req, res) => res.json({ data: (await query('SELECT * FROM failed_jobs ORDER BY id DESC LIMIT 100')).rows })));
// Controlled recovery: re-run the failed job once, then mark resolved only on success.
router.post('/admin/failed-jobs/:id/retry', wrap(async (req, res) => {
  const f = (await query('SELECT * FROM failed_jobs WHERE id=$1 AND resolved_at IS NULL', [req.params.id])).rows[0];
  if (!f || !JOBS[f.job_name]) throw E.notFound();
  const r = await runJob(f.job_name, JOBS[f.job_name], { retries: 1 });
  if (!r.failed) await query('UPDATE failed_jobs SET resolved_at=now() WHERE id=$1', [f.id]);
  res.json({ data: { recovered: !r.failed } });
}));
router.get('/admin/audit', wrap(async (req, res) => {
  const q = z.object({ entity: z.string().max(40).optional(), entityId: z.string().max(60).optional() }).parse(req.query);
  res.json({ data: (await query('SELECT * FROM audit_log WHERE ($1::text IS NULL OR entity=$1) AND ($2::text IS NULL OR entity_id=$2) ORDER BY id DESC LIMIT 200', [q.entity || null, q.entityId || null])).rows });
}));
module.exports = router;
