const express = require('express');
const { z } = require('zod');
const { tx } = require('../db');
const config = require('../config');
const { AppError, E } = require('../errors');
const { wrap } = require('../middleware');
const signing = require('../integrations/signing');
const { applyPaymentEvent } = require('./payments');
const { notify } = require('../services/notify');
const router = express.Router();

function verified(secret) {
  return (req, _res, next) => signing.verify(secret, req.headers['x-sandbox-signature'], req.rawBody)
    ? next() : next(new AppError(401, 'INVALID_SIGNATURE', 'Webhook signature verification failed'));
}
const paymentEvt = z.object({ id: z.string().min(3).max(100), type: z.enum(['payment.succeeded', 'payment.failed']), provider_ref: z.string().min(3).max(100), amount: z.number().positive() });
const esignEvt = z.object({ id: z.string().min(3).max(100), type: z.literal('envelope.completed'), envelope_id: z.string().min(3).max(100) });

router.post('/payments', verified(config.paymentSecret), wrap(async (req, res) => {
  const p = paymentEvt.safeParse(req.body);
  if (!p.success) throw E.validation(p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  const result = await applyPaymentEvent(p.data, req.id);
  res.status(200).json({ received: true, ...result });       // always ack valid events so the provider stops retrying
}));

router.post('/esign', verified(config.esignSecret), wrap(async (req, res) => {
  const p = esignEvt.safeParse(req.body);
  if (!p.success) throw E.validation(p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  const result = await tx(async (c) => {
    const ins = await c.query(`INSERT INTO webhook_events(source,event_id) VALUES ('esign',$1) ON CONFLICT DO NOTHING RETURNING event_id`, [p.data.id]);
    if (!ins.rows[0]) return { duplicate: true };
    const r = await c.query(`UPDATE leases SET signed_at=now() WHERE esign_envelope_id=$1 AND status='pending_signature' AND signed_at IS NULL RETURNING id, tenant_id`, [p.data.envelope_id]);
    if (r.rows[0]) await notify(c, r.rows[0].tenant_id, 'lease.signed', { leaseId: r.rows[0].id });
    return { signed: !!r.rows[0] };
  });
  res.status(200).json({ received: true, ...result });
}));
module.exports = router;
