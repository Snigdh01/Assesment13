// Assessment 15 – incident simulation. Each test: (1) reproduce the failure by corrupting data the way the incident would,
// (2) prove the integrity detector finds it, (3) prove the fixed code path prevents it from happening via the API.
const { run } = require('../scripts/integrity-check');
const { api, reset, world, close, activeLease, apply, payIntent, succeed, pool } = require('./helpers');
let w;
beforeEach(async () => { await reset(); w = await world(); }); afterAll(close);
const bad = async () => (await run(pool)).filter((c) => c.violations > 0).map((c) => c.check);

test('baseline: a healthy end-to-end system has zero integrity violations', async () => {
  const { lease } = await activeLease(w);
  const intent = (await payIntent(w.tenant.token, { kind: 'rent', lease_id: lease.id, rent_schedule_id: (await api('get', `/leases/${lease.id}/rent-schedule`, w.tenant.token)).body.data[0].id, amount: 20000 }, 'inc-key-0001')).body.data;
  await succeed(intent);
  expect(await bad()).toEqual([]);
});

test('INCIDENT 1 incorrect availability: stale unit flag / listing on occupied unit is detected; API derives availability from leases', async () => {
  await pool.query(`UPDATE units SET status='occupied' WHERE id=$1`, [w.unit.id]);                       // simulate a stale/manual flag with no lease behind it
  expect(await bad()).toEqual(expect.arrayContaining(['unit_occupied_without_active_lease', 'published_listing_on_unavailable_unit']));
  expect((await api('get', '/listings')).body.meta.total).toBe(0);                                            // fix: search excludes it
  expect((await api('patch', `/units/${w.unit.id}`, w.owner.token).send({ status: 'occupied' })).status).toBe(400);   // fix: flag can't be set by hand
});

test('INCIDENT 1b: active lease today but unit flag says vacant (listing still visible) is detected AND search stays correct', async () => {
  const { lease } = await activeLease(w, { desired_start: '2024-01-01', term_months: 60 });
  await pool.query(`UPDATE units SET status='vacant' WHERE id=$1`, [w.unit.id]);                           // corrupt the flag
  expect(await bad()).toContain('unit_vacant_but_active_lease_today');
  expect((await api('get', '/listings')).body.meta.total).toBe(0);                                          // defence in depth: lease state wins over the flag
  expect(lease.status).toBe('active');
});

test('INCIDENT 2 duplicate application: concurrent double submit yields one row', async () => {
  const rs = await Promise.all([apply(w), apply(w), apply(w)]);
  expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
  expect(rs.filter((r) => r.status === 409).every((r) => r.body.error.code === 'DUPLICATE_APPLICATION')).toBe(true);
  expect(await bad()).toEqual([]);
});

test('INCIDENT 3 rent payment mismatch: ledger drift and flagged payments are detected; mismatching webhook never touches the ledger', async () => {
  const { lease } = await activeLease(w);
  const row = (await api('get', `/leases/${lease.id}/rent-schedule`, w.tenant.token)).body.data[0];
  const intent = (await payIntent(w.tenant.token, { kind: 'rent', lease_id: lease.id, rent_schedule_id: row.id, amount: 20000 }, 'inc-key-0002')).body.data;
  await succeed(intent, 19999);                                                                              // provider amount differs
  expect(await bad()).toContain('payments_flagged_mismatch_unreviewed');
  await pool.query(`UPDATE rent_schedule SET paid_amount=20000, status='paid' WHERE id=$1`, [row.id]);      // simulate manual/ghost ledger edit
  expect(await bad()).toContain('rent_paid_amount_differs_from_payments');
});

test('INCIDENT 4 document exposure: unrelated reads are impossible via API and would be detected in the audit trail', async () => {
  const { lease } = await activeLease(w);
  const pdf = Buffer.from('%PDF-1.4 x').toString('base64');
  const id = (await api('post', '/documents', w.tenant.token).send({ kind: 'id_proof', filename: 'id.pdf', mime_type: 'application/pdf', content_base64: pdf, lease_id: lease.id })).body.data.id;
  expect((await api('get', `/documents/${id}/download`, w.tenant2.token)).status).toBe(404);
  expect((await api('get', `/documents/${id}/download`, w.broker.token)).status).toBe(404);
  expect(await bad()).toEqual([]);
  await pool.query(`INSERT INTO audit_log(actor_id,action,entity,entity_id) VALUES ($1,'document.download','document',$2)`, [w.tenant2.id, id]);   // what a leak would look like
  expect(await bad()).toEqual(expect.arrayContaining(['document_downloads_by_unrelated_users', 'identity_documents_read_by_non_owner_non_tenant']));
});

test('INCIDENT 5 failed lease workflow: premature/invalid activation is blocked; stuck and inconsistent leases are detected', async () => {
  const a = (await apply(w)).body.data;
  const lease = (await api('post', `/applications/${a.id}/review`, w.broker.token).send({ decision: 'approve' })).body.data.lease;
  for (const step of ['activate']) expect((await api('post', `/leases/${lease.id}/${step}`, w.broker.token)).status).toBe(409);
  await pool.query(`UPDATE leases SET status='active' WHERE id=$1`, [lease.id]);                          // simulate a bad manual fix / bypass
  expect(await bad()).toEqual(expect.arrayContaining(['active_lease_without_signature', 'active_lease_without_rent_schedule', 'active_lease_deposit_not_held']));
  await pool.query(`UPDATE leases SET status='pending_signature', created_at=now()-interval '20 days' WHERE id=$1`, [lease.id]);
  expect(await bad()).toContain('stuck_pending_signature_over_14d');
});
