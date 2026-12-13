const express = require('express');
const { z } = require('zod');
const { query } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate } = require('../middleware');
const { propertyLevel, isManager } = require('../authz');
const analytics = require('../integrations/analyticsClient');
const router = express.Router();
router.use(authenticate);

// The API owns the data; it sends a read-only snapshot to the FastAPI service which only computes. No business data is stored in FastAPI.
router.get('/analytics/properties/:id', validate(z.object({ capRate: z.coerce.number().min(0.01).max(0.25).default(0.06) }), 'query'), wrap(async (req, res) => {
  const level = await propertyLevel(req.user, req.params.id);
  if (!level) throw E.notFound();
  if (!isManager(level)) throw E.forbidden();
  const [units, leases, rent, maint] = await Promise.all([
    query('SELECT id,status,monthly_rent FROM units WHERE property_id=$1', [req.params.id]),
    query(`SELECT l.unit_id,l.start_date,l.end_date,l.monthly_rent,l.status FROM leases l JOIN units u ON u.id=l.unit_id WHERE u.property_id=$1 AND l.status IN ('active','expired','terminated')`, [req.params.id]),
    query(`SELECT r.due_date,r.amount_due,r.paid_amount,r.status FROM rent_schedule r JOIN leases l ON l.id=r.lease_id JOIN units u ON u.id=l.unit_id WHERE u.property_id=$1 AND r.status<>'cancelled'`, [req.params.id]),
    query(`SELECT m.cost FROM maintenance_requests m JOIN units u ON u.id=m.unit_id WHERE u.property_id=$1 AND m.cost IS NOT NULL`, [req.params.id]),
  ]);
  const result = await analytics.post('/v1/analytics/property', {
    as_of: new Date().toISOString().slice(0, 10), cap_rate: req.query.capRate,
    units: units.rows, leases: leases.rows, rent_schedule: rent.rows, maintenance_costs: maint.rows.map((m) => m.cost),
  }, { requestId: req.id });
  res.json({ data: result });
}));
module.exports = router;
