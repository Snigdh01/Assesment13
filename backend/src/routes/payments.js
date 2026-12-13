const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate, requireRole } = require('../middleware');
const { leaseAccess, audit } = require('../authz');
const { paging, uuid, meta } = require('../util/http');
const { cents } = require('../util/dates');
const provider = require('../integrations/paymentProvider');
const router = express.Router();
router.use(authenticate);

const intentSchema = z.object({
  kind: z.enum(['rent', 'deposit']), lease_id: uuid, rent_schedule_id: uuid.optional(), amount: z.number().positive().max(10000000),
}).refine((v) => v.kind !== 'rent' || v.rent_schedule_id, { message: 'rent_schedule_id is required for rent payments', path: ['rent_schedule_id'] });

// Create a payment intent in the (sandbox) PSP. Idempotency-Key is REQUIRED: a retried request must never create a second charge.
router.post('/payments/intents', requireRole('active_tenant', 'prospective_tenant'), validate(intentSchema), wrap(async (req, res) => {
  const key = req.headers['idempotency-key'];
  if (!key || !/^[\w.-]{8,100}$/.test(String(key))) throw E.badRequest('A valid Idempotency-Key header (8-100 chars) is required');
  const b = req.body;
  const existing = (await query('SELECT * FROM payments WHERE user_id=$1 AND idempotency_key=$2', [req.user.id, key])).rows[0];
  if (existing) {
    const same = existing.lease_id === b.lease_id && existing.kind === b.kind && cents(existing.amount) === cents(b.amount) && (existing.rent_schedule_id || null) === (b.rent_schedule_id || null);
    if (!same) throw E.conflict('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used with different parameters');
    return res.status(200).json({ data: existing, replayed: true, sandbox: true });
  }
  const { lease } = await leaseAccess(req.user, b.lease_id);
  if (lease.tenant_id !== req.user.id) throw E.notFound();     // only the tenant of the lease pays for it
  if (b.kind === 'rent') {
    if (lease.status !== 'active') throw E.conflict('INVALID_STATE', 'Rent can only be paid on an active lease');
    const rs = (await query('SELECT * FROM rent_schedule WHERE id=$1 AND lease_id=$2', [b.rent_schedule_id, lease.id])).rows[0];
    if (!rs) throw E.notFound('Rent instalment not found');
    if (['paid', 'cancelled'].includes(rs.status)) throw E.conflict('INVALID_STATE', `Instalment is already ${rs.status}`);
    if (cents(b.amount) > cents(rs.amount_due) - cents(rs.paid_amount)) throw E.validation([{ field: 'amount', message: 'exceeds the outstanding balance' }]);
  } else {
    const d = (await query('SELECT * FROM deposits WHERE lease_id=$1', [lease.id])).rows[0];
    if (!d || d.status !== 'pending') throw E.conflict('INVALID_STATE', 'No pending deposit for this lease');
    if (cents(b.amount) !== cents(d.amount)) throw E.validation([{ field: 'amount', message: `deposit must be exactly ${d.amount}` }]);
  }
  const intent = await provider.createIntent({ amount: b.amount });   // external call happens BEFORE the insert; a crash here at worst leaves an orphan sandbox intent, never a duplicate ledger entry
  const { rows } = await query(
    `INSERT INTO payments(user_id,lease_id,kind,rent_schedule_id,amount,provider_ref,idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [req.user.id, lease.id, b.kind, b.rent_schedule_id || null, b.amount, intent.providerRef, key]);
  res.status(201).json({ data: rows[0], sandbox: true });
}));

router.get('/payments', validate(paging, 'query'), wrap(async (req, res) => {
  const { page, pageSize } = req.query;
  const mgr = req.user.role === 'admin' ? 'TRUE'
    : `EXISTS (SELECT 1 FROM properties p WHERE p.id=u.property_id AND (p.owner_id=$1 OR EXISTS (SELECT 1 FROM property_staff s WHERE s.property_id=p.id AND s.user_id=$1 AND s.staff_role='broker')))`;
  const from = 'FROM payments pay JOIN leases l ON l.id=pay.lease_id JOIN units u ON u.id=l.unit_id';
  const where = `(pay.user_id=$1 OR ${mgr})`;
  const total = (await query(`SELECT count(*)::int n ${from} WHERE ${where}`, [req.user.id])).rows[0].n;
  const { rows } = await query(`SELECT pay.* ${from} WHERE ${where} ORDER BY pay.created_at DESC, pay.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, [req.user.id]);
  res.json({ data: rows, meta: meta(page, pageSize, total) });
}));

module.exports = router;

// ---------- webhook processing (mounted un-authenticated; trust comes from the HMAC signature) ----------
// Idempotent on (source,event_id); everything for one event commits or rolls back together.
async function applyPaymentEvent(evt, requestId) {
  return tx(async (c) => {
    const ins = await c.query(`INSERT INTO webhook_events(source,event_id) VALUES ('payments',$1) ON CONFLICT DO NOTHING RETURNING event_id`, [evt.id]);
    if (!ins.rows[0]) return { duplicate: true };
    const pay = (await c.query('SELECT * FROM payments WHERE provider_ref=$1 FOR UPDATE', [evt.provider_ref])).rows[0];
    if (!pay) return { ignored: 'unknown provider_ref' };
    if (pay.status !== 'pending') return { ignored: `payment already ${pay.status}` };
    const set = async (status) => { await c.query('UPDATE payments SET status=$2 WHERE id=$1', [pay.id, status]); return { status }; };
    if (evt.type === 'payment.failed') return set('failed');
    if (cents(evt.amount) !== cents(pay.amount)) {            // provider says a different amount than we intended: never apply to the ledger
      await c.query(`INSERT INTO audit_log(action,entity,entity_id,detail,request_id) VALUES ('payment.mismatch','payment',$1,$2,$3)`, [pay.id, JSON.stringify({ expected: pay.amount, received: evt.amount }), requestId]);
      return set('mismatch');
    }
    if (pay.kind === 'deposit') {
      await c.query(`UPDATE deposits SET status='held' WHERE lease_id=$1 AND status='pending'`, [pay.lease_id]);
      return set('succeeded');
    }
    const rs = (await c.query('SELECT * FROM rent_schedule WHERE id=$1 FOR UPDATE', [pay.rent_schedule_id])).rows[0];
    const paid = cents(rs.paid_amount) + cents(pay.amount);
    if (paid > cents(rs.amount_due) || rs.status === 'cancelled') return set('rejected_overpay');
    await c.query(`UPDATE rent_schedule SET paid_amount=$2, status=$3, paid_at=CASE WHEN $3='paid' THEN now() ELSE paid_at END WHERE id=$1`,
      [rs.id, paid / 100, paid === cents(rs.amount_due) ? 'paid' : 'partial']);
    return set('succeeded');
  });
}
module.exports.applyPaymentEvent = applyPaymentEvent;
module.exports.audit = audit;
