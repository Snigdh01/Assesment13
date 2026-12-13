const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate } = require('../middleware');
const { requirePropertyManager, unitContext } = require('../authz');
const { paging, uuid, dateStr, meta } = require('../util/http');
const analytics = require('../integrations/analyticsClient');
const router = express.Router();

// A listing is "available" only if published AND the unit is vacant AND no active lease covers it (derived from lease state, never from the flag alone).
const AVAILABLE = `l.status='published' AND u.status='vacant' AND NOT EXISTS (SELECT 1 FROM leases x WHERE x.unit_id=u.id AND x.status='active' AND x.end_date >= current_date)`;
const PUBLIC_COLS = `l.id, l.title, l.description, l.asking_rent, l.available_from, l.published_at, u.id AS unit_id, u.unit_number, u.bedrooms, u.bathrooms, u.area_sqft,
  p.id AS property_id, p.name AS property_name, p.address_line, p.city, p.state, p.latitude, p.longitude`;

const searchSchema = paging.extend({
  q: z.string().trim().max(100).optional(),
  city: z.string().trim().max(100).optional(),
  minRent: z.coerce.number().min(0).optional(),
  maxRent: z.coerce.number().min(0).optional(),
  bedrooms: z.coerce.number().int().min(0).max(20).optional(),
  sort: z.enum(['newest', 'rent_asc', 'rent_desc']).default('newest'),
}).refine((v) => v.minRent === undefined || v.maxRent === undefined || v.minRent <= v.maxRent, { message: 'minRent must be <= maxRent', path: ['minRent'] });

router.get('/listings', validate(searchSchema, 'query'), wrap(async (req, res) => {
  const { page, pageSize, q, city, minRent, maxRent, bedrooms, sort } = req.query;
  const where = [AVAILABLE]; const params = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  if (q) {
    params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
    where.push(`(l.title ILIKE $${params.length} OR p.name ILIKE $${params.length} OR p.address_line ILIKE $${params.length})`);
  }
  if (city) add('lower(p.city) = lower(?)', city);
  if (minRent !== undefined) add('l.asking_rent >= ?', minRent);
  if (maxRent !== undefined) add('l.asking_rent <= ?', maxRent);
  if (bedrooms !== undefined) add('u.bedrooms >= ?', bedrooms);
  const order = { newest: 'l.published_at DESC, l.id', rent_asc: 'l.asking_rent ASC, l.id', rent_desc: 'l.asking_rent DESC, l.id' }[sort];
  const from = 'FROM listings l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id';
  const total = (await query(`SELECT count(*)::int n ${from} WHERE ${where.join(' AND ')}`, params)).rows[0].n;
  const { rows } = await query(`SELECT ${PUBLIC_COLS} ${from} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params);
  res.json({ data: rows, meta: meta(page, pageSize, total) });
}));

// Location-aware search: SQL bounding-box prefilter (indexed) -> FastAPI service does exact haversine ranking + area analytics.
const nearbySchema = z.object({
  lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().positive().max(200).default(5),
  maxRent: z.coerce.number().positive().optional(), bedrooms: z.coerce.number().int().min(0).optional(),
});
router.get('/search/nearby', validate(nearbySchema, 'query'), wrap(async (req, res) => {
  const { lat, lng, radiusKm, maxRent, bedrooms } = req.query;
  const dLat = radiusKm / 111.0, dLng = radiusKm / (111.0 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
  const params = [lat - dLat, lat + dLat, lng - dLng, lng + dLng];
  let extra = '';
  if (maxRent) { params.push(maxRent); extra += ` AND l.asking_rent <= $${params.length}`; }
  if (bedrooms !== undefined) { params.push(bedrooms); extra += ` AND u.bedrooms >= $${params.length}`; }
  const { rows } = await query(
    `SELECT ${PUBLIC_COLS} FROM listings l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id
      WHERE ${AVAILABLE} AND p.latitude BETWEEN $1 AND $2 AND p.longitude BETWEEN $3 AND $4${extra} LIMIT 500`, params);
  const ranked = await analytics.post('/v1/geo/rank', {
    origin: { lat, lng }, radius_km: radiusKm,
    candidates: rows.map((r) => ({ id: r.id, lat: Number(r.latitude), lng: Number(r.longitude), rent: Number(r.asking_rent), bedrooms: r.bedrooms })),
  }, { requestId: req.id });
  const byId = new Map(rows.map((r) => [r.id, r]));
  res.json({ data: ranked.results.map((x) => ({ ...byId.get(x.id), distance_km: x.distance_km })), area: ranked.area });
}));

router.get('/listings/:id', wrap(async (req, res) => {
  const { rows } = await query(`SELECT ${PUBLIC_COLS}, (${AVAILABLE}) AS is_available FROM listings l JOIN units u ON u.id=l.unit_id JOIN properties p ON p.id=u.property_id WHERE l.id=$1 AND l.status IN ('published')`, [req.params.id]);
  if (!rows[0]) throw E.notFound();
  res.json({ data: rows[0] });
}));

// ---- authenticated management ----
router.use(authenticate);
const createSchema = z.object({ title: z.string().trim().min(3).max(200), description: z.string().max(4000).optional(), asking_rent: z.number().positive().optional(), available_from: dateStr });

router.post('/units/:unitId/listings', validate(createSchema), wrap(async (req, res) => {
  const unit = await unitContext(req.params.unitId);
  if (!unit) throw E.notFound();
  await requirePropertyManager(req.user, unit.property_id);
  const b = req.body;
  const out = await tx(async (c) => {
    const { rows } = await c.query('INSERT INTO listings(unit_id,title,description,asking_rent,available_from,created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [unit.id, b.title, b.description, b.asking_rent || unit.monthly_rent, b.available_from, req.user.id]);
    await c.query('INSERT INTO listing_history(listing_id,from_status,to_status,changed_by) VALUES ($1,NULL,$2,$3)', [rows[0].id, 'draft', req.user.id]);
    return rows[0];
  });
  res.status(201).json({ data: out });
}));

const transitions = { publish: ['draft', 'published'], close: ['published', 'closed'] };
for (const action of Object.keys(transitions)) {
  router.post(`/listings/:id/${action}`, wrap(async (req, res) => {
    const out = await tx(async (c) => {
      const { rows } = await c.query('SELECT l.*, u.property_id, u.status AS unit_status FROM listings l JOIN units u ON u.id=l.unit_id WHERE l.id=$1 FOR UPDATE OF l', [req.params.id]);
      const l = rows[0];
      if (!l) throw E.notFound();
      await requirePropertyManager(req.user, l.property_id, c);
      const [from, to] = transitions[action];
      const okFrom = action === 'close' ? ['draft', 'published'].includes(l.status) : l.status === from;
      if (!okFrom) throw E.conflict('INVALID_STATE', `Cannot ${action} a listing in status '${l.status}'`);
      if (action === 'publish' && l.unit_status !== 'vacant') throw E.conflict('UNIT_NOT_VACANT', 'Only vacant units can be published');
      const r = await c.query(`UPDATE listings SET status=$2, published_at=CASE WHEN $2='published' THEN now() ELSE published_at END WHERE id=$1 RETURNING *`, [l.id, to]);
      await c.query('INSERT INTO listing_history(listing_id,from_status,to_status,changed_by) VALUES ($1,$2,$3,$4)', [l.id, l.status, to, req.user.id]);
      return r.rows[0];
    });
    res.json({ data: out });
  }));
}

router.get('/listings/:id/history', wrap(async (req, res) => {
  const l = (await query('SELECT u.property_id FROM listings l JOIN units u ON u.id=l.unit_id WHERE l.id=$1', [req.params.id])).rows[0];
  if (!l) throw E.notFound();
  await requirePropertyManager(req.user, l.property_id);
  res.json({ data: (await query('SELECT * FROM listing_history WHERE listing_id=$1 ORDER BY id', [req.params.id])).rows });
}));

router.uuid = uuid;
module.exports = router;
