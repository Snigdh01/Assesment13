const express = require('express');
const { z } = require('zod');
const { query } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate, requireRole } = require('../middleware');
const { propertyLevel, requirePropertyManager, isManager, audit } = require('../authz');
const { paging, uuid, meta } = require('../util/http');
const router = express.Router();
router.use(authenticate);

const propertySchema = z.object({
  name: z.string().trim().min(1).max(160),
  address_line: z.string().trim().min(1).max(240),
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().max(100).optional(),
  postal_code: z.string().trim().max(20).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  description: z.string().max(4000).optional(),
});
const unitSchema = z.object({
  unit_number: z.string().trim().min(1).max(40),
  bedrooms: z.number().int().min(0).max(20),
  bathrooms: z.number().min(0).max(20),
  area_sqft: z.number().int().positive().max(100000).optional(),
  monthly_rent: z.number().positive().max(10000000),
});

router.post('/properties', requireRole('owner', 'admin'), validate(propertySchema.extend({ owner_id: uuid.optional() })), wrap(async (req, res) => {
  const b = req.body;
  const ownerId = req.user.role === 'admin' && b.owner_id ? b.owner_id : req.user.id;
  const { rows } = await query(
    `INSERT INTO properties(owner_id,name,address_line,city,state,postal_code,latitude,longitude,description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [ownerId, b.name, b.address_line, b.city, b.state, b.postal_code, b.latitude, b.longitude, b.description]);
  await audit({ query }, req, 'property.create', 'property', rows[0].id);
  res.status(201).json({ data: rows[0] });
}));

// Scoped listing: owners see theirs, brokers/facility managers see assigned, admins see all.
router.get('/properties', validate(paging, 'query'), wrap(async (req, res) => {
  const { page, pageSize } = req.query;
  const scope = req.user.role === 'admin' ? '' : 'WHERE p.owner_id=$1 OR EXISTS (SELECT 1 FROM property_staff s WHERE s.property_id=p.id AND s.user_id=$1)';
  const params = req.user.role === 'admin' ? [] : [req.user.id];
  const total = (await query(`SELECT count(*)::int AS n FROM properties p ${scope}`, params)).rows[0].n;
  const { rows } = await query(
    `SELECT p.*, (SELECT count(*)::int FROM units u WHERE u.property_id=p.id) AS unit_count FROM properties p ${scope}
      ORDER BY p.created_at DESC, p.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params);
  res.json({ data: rows, meta: meta(page, pageSize, total) });
}));

router.get('/properties/:id', wrap(async (req, res) => {
  const level = await propertyLevel(req.user, req.params.id);
  if (!level) throw E.notFound();
  const { rows } = await query('SELECT * FROM properties WHERE id=$1', [req.params.id]);
  res.json({ data: { ...rows[0], access_level: level } });
}));

router.patch('/properties/:id', validate(propertySchema.partial()), wrap(async (req, res) => {
  await requirePropertyManager(req.user, req.params.id);
  const keys = Object.keys(req.body);
  if (!keys.length) throw E.badRequest('No fields to update');
  const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(',');
  const { rows } = await query(`UPDATE properties SET ${sets} WHERE id=$1 RETURNING *`, [req.params.id, ...keys.map((k) => req.body[k])]);
  await audit({ query }, req, 'property.update', 'property', req.params.id, { fields: keys });
  res.json({ data: rows[0] });
}));

// Assign broker / facility manager (owner or admin only).
router.post('/properties/:id/staff', validate(z.object({ user_id: uuid, staff_role: z.enum(['broker', 'facility_manager']) })), wrap(async (req, res) => {
  const level = await propertyLevel(req.user, req.params.id);
  if (!level) throw E.notFound();
  if (!['owner', 'admin'].includes(level)) throw E.forbidden();
  const u = (await query('SELECT id,role FROM users WHERE id=$1 AND is_active', [req.body.user_id])).rows[0];
  if (!u) throw E.notFound('User not found');
  if (u.role !== req.body.staff_role) throw E.badRequest(`User must have the ${req.body.staff_role} role`);
  await query('INSERT INTO property_staff(property_id,user_id,staff_role) VALUES ($1,$2,$3) ON CONFLICT (property_id,user_id) DO UPDATE SET staff_role=EXCLUDED.staff_role',
    [req.params.id, u.id, req.body.staff_role]);
  await audit({ query }, req, 'property.staff.assign', 'property', req.params.id, req.body);
  res.status(204).end();
}));

router.post('/properties/:id/units', validate(unitSchema), wrap(async (req, res) => {
  await requirePropertyManager(req.user, req.params.id);
  const b = req.body;
  const { rows } = await query(
    'INSERT INTO units(property_id,unit_number,bedrooms,bathrooms,area_sqft,monthly_rent) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [req.params.id, b.unit_number, b.bedrooms, b.bathrooms, b.area_sqft, b.monthly_rent]);
  res.status(201).json({ data: rows[0] });
}));

router.get('/properties/:id/units', validate(paging, 'query'), wrap(async (req, res) => {
  const level = await propertyLevel(req.user, req.params.id);
  if (!level) throw E.notFound();
  const { page, pageSize } = req.query;
  const total = (await query('SELECT count(*)::int n FROM units WHERE property_id=$1', [req.params.id])).rows[0].n;
  const { rows } = await query(`SELECT * FROM units WHERE property_id=$1 ORDER BY unit_number LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, [req.params.id]);
  res.json({ data: rows, meta: meta(page, pageSize, total), level });
}));

router.patch('/units/:id', validate(unitSchema.partial().extend({ status: z.enum(['vacant', 'occupied', 'maintenance']).optional() })), wrap(async (req, res) => {
  const u = (await query('SELECT property_id FROM units WHERE id=$1', [req.params.id])).rows[0];
  if (!u) throw E.notFound();
  await requirePropertyManager(req.user, u.property_id);
  const keys = Object.keys(req.body);
  if (!keys.length) throw E.badRequest('No fields to update');
  // status 'occupied' is owned by the lease engine; it cannot be set by hand
  if (req.body.status === 'occupied') throw E.badRequest('Unit occupancy is controlled by lease activation');
  const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(',');
  const { rows } = await query(`UPDATE units SET ${sets} WHERE id=$1 RETURNING *`, [req.params.id, ...keys.map((k) => req.body[k])]);
  res.json({ data: rows[0] });
}));

module.exports = router;
module.exports.isManager = isManager;
