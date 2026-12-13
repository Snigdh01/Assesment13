const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const { pool } = require('../src/db');
const { createApp } = require('../src/app');
const signing = require('../src/integrations/signing');
const dates = require('../src/util/dates');

const app = createApp();
const api = (m, url, token) => { const r = request(app)[m](`/api/v1${url}`); return token ? r.set('Authorization', `Bearer ${token}`) : r; };
let hash;
async function reset() {
  await pool.query('TRUNCATE users, webhook_events, failed_jobs, audit_log RESTART IDENTITY CASCADE');
}
async function user(name, role) {
  hash = hash || (await bcrypt.hash('Password#12345', 4));
  const { rows } = await pool.query('INSERT INTO users(email,password_hash,name,role) VALUES ($1,$2,$3,$4) RETURNING *', [`${name}@example.test`, hash, name, role]);
  const u = rows[0];
  return { ...u, token: jwt.sign({ sub: u.id, role: u.role, tv: u.token_version }, config.jwtSecret, { expiresIn: 600 }) };
}
// Synthetic world: owner + assigned broker + assigned facility manager + 2 tenants + one property/unit with a published listing.
async function world() {
  const [admin, owner, broker, fm, tenant, tenant2, stranger] = await Promise.all([
    user('admin', 'admin'), user('owner', 'owner'), user('broker', 'broker'), user('fm', 'facility_manager'),
    user('tenant', 'prospective_tenant'), user('tenant2', 'prospective_tenant'), user('stranger', 'broker')]);
  const prop = (await api('post', '/properties', owner.token).send({ name: 'Test Towers', address_line: '1 Test Rd', city: 'Bhopal', latitude: 23.2599, longitude: 77.4126 })).body.data;
  await api('post', `/properties/${prop.id}/staff`, owner.token).send({ user_id: broker.id, staff_role: 'broker' });
  await api('post', `/properties/${prop.id}/staff`, owner.token).send({ user_id: fm.id, staff_role: 'facility_manager' });
  const unit = (await api('post', `/properties/${prop.id}/units`, owner.token).send({ unit_number: '101', bedrooms: 2, bathrooms: 1, area_sqft: 800, monthly_rent: 20000 })).body.data;
  const listing = (await api('post', `/units/${unit.id}/listings`, broker.token).send({ title: 'Sunny 2BHK', available_from: dates.today() })).body.data;
  await api('post', `/listings/${listing.id}/publish`, broker.token);
  return { admin, owner, broker, fm, tenant, tenant2, stranger, prop, unit, listing };
}
const sendWebhook = (path, secret, body, ts) => {
  const raw = JSON.stringify(body);
  return request(app).post(`/api/v1/webhooks${path}`).set('Content-Type', 'application/json').set('X-Sandbox-Signature', signing.header(secret, raw, ts)).send(raw);
};
async function apply(w, tenant = w.tenant, extra = {}) {
  return api('post', `/listings/${w.listing.id}/applications`, tenant.token).send({ desired_start: '2026-01-31', term_months: 6, ...extra });
}
async function approve(w, appId, body = {}) {
  return api('post', `/applications/${appId}/review`, w.broker.token).send({ decision: 'approve', ...body });
}
async function draftLease(w, extra) {
  const a = (await apply(w, w.tenant, extra)).body.data;
  return (await approve(w, a.id)).body.data.lease;
}
async function payIntent(token, body, key) {
  return api('post', '/payments/intents', token).set('Idempotency-Key', key).send(body);
}
async function succeed(intent, amount) {
  return sendWebhook('/payments', config.paymentSecret, { id: `evt_${intent.provider_ref}_${Math.random().toString(36).slice(2, 8)}`, type: 'payment.succeeded', provider_ref: intent.provider_ref, amount: amount ?? intent.amount });
}
// Drives a lease through the full gated workflow to ACTIVE.
async function activeLease(w, extra) {
  const lease = await draftLease(w, extra);
  const s = await api('post', `/leases/${lease.id}/send-for-signature`, w.broker.token);
  await sendWebhook('/esign', config.esignSecret, { id: `es_${lease.id}`, type: 'envelope.completed', envelope_id: s.body.data.esign_envelope_id });
  const dep = (await payIntent(w.tenant.token, { kind: 'deposit', lease_id: lease.id, amount: lease.deposit_amount }, `dep-${lease.id}`)).body.data;
  await succeed(dep);
  const act = await api('post', `/leases/${lease.id}/activate`, w.broker.token);
  return { lease: act.body.data, res: act };
}
const close = () => pool.end();
module.exports = { app, api, reset, user, world, sendWebhook, apply, approve, draftLease, payIntent, succeed, activeLease, close, request, pool, config, dates };
