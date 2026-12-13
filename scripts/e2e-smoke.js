// Full-stack smoke test against RUNNING services (real PostgreSQL, real FastAPI, no stubs).
// Usage: API=http://localhost:4000 WEB=http://localhost:3000 node scripts/e2e-smoke.js
const crypto = require('crypto');
const API = (process.env.API || 'http://localhost:4000') + '/api/v1';
const WEB = process.env.WEB;
const PAY = process.env.PAYMENT_WEBHOOK_SECRET || 'dev-payment-sandbox-secret';
const ESIGN = process.env.ESIGN_WEBHOOK_SECRET || 'dev-esign-sandbox-secret';
let passed = 0;
const ok = (name, cond, extra = '') => { if (!cond) { console.error(`FAIL  ${name} ${extra}`); process.exit(1); } passed++; console.log(`ok    ${name}`); };
async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  let json = {}; try { json = await res.json(); } catch {}
  return { status: res.status, ...json };
}
const login = async (email) => (await call('POST', '/auth/login', { body: { email, password: 'Password#12345' } })).data.accessToken;
const hook = async (path, secret, body) => {
  const raw = JSON.stringify(body), t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  const res = await fetch(`${API}/webhooks${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sandbox-signature': `t=${t},v1=${sig}` }, body: raw });
  return res.json();
};
(async () => {
  const email = `smoke_${Date.now()}@example.test`;
  ok('register tenant', (await call('POST', '/auth/register', { body: { email, password: 'Password#12345', name: 'Smoke Tenant', role: 'prospective_tenant' } })).status === 201);
  const tenant = await login(email), broker = await login('broker@example.test'), owner = await login('owner@example.test'), fm = await login('facility@example.test');
  const search = await call('GET', '/listings?city=Bhopal&pageSize=5');
  ok('public search returns seeded listings', search.data.length > 0);
  const near = await call('GET', '/search/nearby?lat=23.2599&lng=77.4126&radiusKm=5');
  ok('geospatial search via real FastAPI service', near.status === 200 && near.data.length > 0 && typeof near.data[0].distance_km === 'number' && near.area.count > 0, JSON.stringify(near).slice(0, 200));
  const listing = search.data[Math.floor(Math.random() * search.data.length)];
  const year = 2030 + Math.floor(Math.random() * 60);
  const a = await call('POST', `/listings/${listing.id}/applications`, { token: tenant, headers: { 'idempotency-key': `smoke-${Date.now()}` }, body: { desired_start: `${year}-01-15`, term_months: 6 } });
  ok('application submitted', a.status === 201, JSON.stringify(a));
  ok('duplicate application rejected', (await call('POST', `/listings/${listing.id}/applications`, { token: tenant, body: { desired_start: `${year}-01-15`, term_months: 6 } })).status === 409);
  const rev = await call('POST', `/applications/${a.data.id}/review`, { token: broker, body: { decision: 'approve' } });
  ok('approval creates DRAFT lease only', rev.status === 200 && rev.data.lease.status === 'draft', JSON.stringify(rev));
  const lease = rev.data.lease;
  ok('activation blocked before signature', (await call('POST', `/leases/${lease.id}/activate`, { token: broker })).status === 409);
  const sent = await call('POST', `/leases/${lease.id}/send-for-signature`, { token: broker });
  ok('sent for (sandbox) signature', sent.data.status === 'pending_signature' && sent.sandbox === true);
  ok('forged e-sign webhook rejected', (await fetch(`${API}/webhooks/esign`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sandbox-signature': 't=1,v1=00' }, body: '{}' })).status === 401);
  ok('signed webhook accepted', (await hook('/esign', ESIGN, { id: `es-${lease.id}`, type: 'envelope.completed', envelope_id: sent.data.esign_envelope_id })).signed === true);
  ok('activation blocked until deposit held', (await call('POST', `/leases/${lease.id}/activate`, { token: broker })).status === 409);
  const dep = await call('POST', '/payments/intents', { token: tenant, headers: { 'idempotency-key': `dep-${lease.id}` }, body: { kind: 'deposit', lease_id: lease.id, amount: lease.deposit_amount } });
  ok('deposit intent created (sandbox)', dep.status === 201);
  await hook('/payments', PAY, { id: `pe-${dep.data.id}`, type: 'payment.succeeded', provider_ref: dep.data.provider_ref, amount: dep.data.amount });
  const act = await call('POST', `/leases/${lease.id}/activate`, { token: broker });
  ok('lease activated after approval + signature + deposit', act.status === 200 && act.data.status === 'active', JSON.stringify(act));
  const sched = await call('GET', `/leases/${lease.id}/rent-schedule`, { token: tenant });
  ok('rent schedule generated (6 instalments)', sched.data.length === 6);
  const inst = sched.data[0];
  const pay = await call('POST', '/payments/intents', { token: tenant, headers: { 'idempotency-key': `rent-${inst.id}` }, body: { kind: 'rent', lease_id: lease.id, rent_schedule_id: inst.id, amount: inst.amount_due } });
  const evt = { id: `pe-${pay.data.id}`, type: 'payment.succeeded', provider_ref: pay.data.provider_ref, amount: pay.data.amount };
  await hook('/payments', PAY, evt);
  ok('duplicate webhook delivery is a no-op', (await hook('/payments', PAY, evt)).duplicate === true);
  ok('instalment paid', (await call('GET', `/leases/${lease.id}/rent-schedule`, { token: tenant })).data[0].status === 'paid');
  const m = await call('POST', '/maintenance', { token: tenant, body: { unit_id: lease.unit_id, title: 'Smoke leak', description: 'Smoke test leak in bathroom' } });
  ok('maintenance raised by active tenant', m.status === 201);
  ok('facility manager assignment', (await call('POST', `/maintenance/${m.data.id}/assign`, { token: owner, body: { assignee_id: (await call('GET', '/auth/me', { token: fm })).data.id } })).data.status === 'assigned');
  ok('status flow in_progress -> resolved', (await call('POST', `/maintenance/${m.data.id}/status`, { token: fm, body: { status: 'in_progress' } })).status === 200 && (await call('POST', `/maintenance/${m.data.id}/status`, { token: fm, body: { status: 'resolved', cost: 500 } })).status === 200);
  const an = await call('GET', `/analytics/properties/${listing.property_id}`, { token: owner });
  ok('property analytics via real FastAPI service', an.status === 200 && typeof an.data.occupancy_rate === 'number' && an.data.assumptions.length > 0, JSON.stringify(an).slice(0, 200));
  ok('stranger tenant cannot read the lease (404)', (await call('GET', `/leases/${lease.id}`, { token: await (async () => { const e = `other_${Date.now()}@example.test`; await call('POST', '/auth/register', { body: { email: e, password: 'Password#12345', name: 'Other', role: 'prospective_tenant' } }); return login2(e); })() })).status === 404);
  if (WEB) {
    for (const p of ['/search', '/login', '/register']) { const r = await fetch(WEB + p); ok(`frontend ${p} -> 200`, r.status === 200); }
    const h = await fetch(WEB + '/search'); ok('frontend sends security headers', h.headers.get('x-content-type-options') === 'nosniff' && h.headers.get('x-frame-options') === 'DENY');
  }
  console.log(`\nSMOKE TEST PASSED (${passed} checks)`);
  async function login2(e) { return (await call('POST', '/auth/login', { body: { email: e, password: 'Password#12345' } })).data.accessToken; }
})().catch((e) => { console.error('SMOKE ERROR', e); process.exit(1); });
