const { api, reset, world, close, apply, approve, draftLease, activeLease, sendWebhook, pool, config } = require('./helpers');
let w;
beforeEach(async () => { await reset(); w = await world(); }); afterAll(close);

describe('inquiries & visits', () => {
  test('prospect inquires; manager sees it; stranger cannot', async () => {
    const r = await api('post', `/listings/${w.listing.id}/inquiries`, w.tenant.token).send({ message: 'Is it pet friendly?' });
    expect(r.status).toBe(201);
    expect((await api('get', '/inquiries', w.broker.token)).body.meta.total).toBe(1);
    expect((await api('get', '/inquiries', w.stranger.token)).body.meta.total).toBe(0);
    expect((await api('patch', `/inquiries/${r.body.data.id}`, w.stranger.token).send({ status: 'closed' })).status).toBe(404);
    expect((await api('patch', `/inquiries/${r.body.data.id}`, w.broker.token).send({ status: 'contacted' })).status).toBe(200);
  });
  test('visit slot cannot be double-booked; past dates rejected; prospects may only cancel', async () => {
    const at = new Date(Date.now() + 86400000 * 3).toISOString();
    const v = await api('post', `/listings/${w.listing.id}/visits`, w.tenant.token).send({ scheduled_at: at });
    expect(v.status).toBe(201);
    expect((await api('post', `/listings/${w.listing.id}/visits`, w.tenant2.token).send({ scheduled_at: at })).status).toBe(409);
    expect((await api('post', `/listings/${w.listing.id}/visits`, w.tenant2.token).send({ scheduled_at: '2020-01-01T10:00:00Z' })).status).toBe(422);
    expect((await api('patch', `/visits/${v.body.data.id}`, w.tenant.token).send({ status: 'confirmed' })).status).toBe(403);
    expect((await api('patch', `/visits/${v.body.data.id}`, w.broker.token).send({ status: 'confirmed' })).status).toBe(200);
    expect((await api('patch', `/visits/${v.body.data.id}`, w.tenant.token).send({ status: 'cancelled' })).status).toBe(200);
  });
});

describe('application workflow (Assessment 07/12)', () => {
  test('duplicate application is rejected; Idempotency-Key replay returns the original', async () => {
    const a = await api('post', `/listings/${w.listing.id}/applications`, w.tenant.token).set('Idempotency-Key', 'app-key-0001').send({ desired_start: '2026-02-01', term_months: 11 });
    expect(a.status).toBe(201);
    const replay = await api('post', `/listings/${w.listing.id}/applications`, w.tenant.token).set('Idempotency-Key', 'app-key-0001').send({ desired_start: '2026-02-01', term_months: 11 });
    expect(replay.status).toBe(200); expect(replay.body.data.id).toBe(a.body.data.id);
    const dup = await apply(w);
    expect(dup.status).toBe(409); expect(dup.body.error.code).toBe('DUPLICATE_APPLICATION');
  });
  test('concurrent duplicate submits create exactly one application', async () => {
    const rs = await Promise.all([1, 2, 3, 4].map(() => apply(w)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await pool.query('SELECT count(*)::int n FROM applications')).rows[0].n).toBe(1);
  });
  test('approval creates a DRAFT lease only: no tenancy yet, unit still vacant, tenant still prospective', async () => {
    const a = (await apply(w)).body.data;
    const r = await approve(w, a.id);
    expect(r.status).toBe(200);
    expect(r.body.data.lease.status).toBe('draft');
    expect((await pool.query('SELECT status FROM units WHERE id=$1', [w.unit.id])).rows[0].status).toBe('vacant');
    expect((await pool.query('SELECT role FROM users WHERE id=$1', [w.tenant.id])).rows[0].role).toBe('prospective_tenant');
    expect((await pool.query('SELECT count(*)::int n FROM rent_schedule')).rows[0].n).toBe(0);
  });
  test('tenant cannot approve; stranger broker gets 404; reviewing twice -> 409', async () => {
    const a = (await apply(w)).body.data;
    expect((await api('post', `/applications/${a.id}/review`, w.tenant.token).send({ decision: 'approve' })).status).toBe(404);
    expect((await api('post', `/applications/${a.id}/review`, w.stranger.token).send({ decision: 'approve' })).status).toBe(404);
    expect((await approve(w, a.id)).status).toBe(200);
    expect((await approve(w, a.id)).status).toBe(409);
  });
  test('two applicants, overlapping dates, approved concurrently -> exactly one wins', async () => {
    const a1 = (await apply(w, w.tenant, { desired_start: '2026-03-01' })).body.data;
    const a2 = (await apply(w, w.tenant2, { desired_start: '2026-04-01' })).body.data;
    const rs = await Promise.all([approve(w, a1.id), approve(w, a2.id)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await pool.query('SELECT count(*)::int n FROM leases')).rows[0].n).toBe(1);
  });
  test('non-overlapping later dates may both be approved', async () => {
    const a1 = (await apply(w, w.tenant, { desired_start: '2026-01-01', term_months: 3 })).body.data;
    const a2 = (await apply(w, w.tenant2, { desired_start: '2026-04-01', term_months: 3 })).body.data;
    expect((await approve(w, a1.id)).status).toBe(200);
    expect((await approve(w, a2.id)).status).toBe(200);
  });
  test('rejecting an application creates no lease and frees the applicant to re-apply', async () => {
    const a = (await apply(w)).body.data;
    expect((await api('post', `/applications/${a.id}/review`, w.broker.token).send({ decision: 'reject' })).status).toBe(200);
    expect((await pool.query('SELECT count(*)::int n FROM leases')).rows[0].n).toBe(0);
    expect((await apply(w)).status).toBe(201);
  });
  test('validation: bad date / term', async () => {
    expect((await apply(w, w.tenant, { desired_start: '2026-02-30' })).status).toBe(422);
    expect((await apply(w, w.tenant, { term_months: 0 })).status).toBe(422);
  });
});

describe('lease activation gates & overlap protection (capstone challenge)', () => {
  test('cannot activate: unsigned -> 409; draft -> 409; unpaid deposit -> 409', async () => {
    const lease = await draftLease(w);
    expect((await api('post', `/leases/${lease.id}/activate`, w.broker.token)).body.error.code).toBe('INVALID_STATE');
    const s = await api('post', `/leases/${lease.id}/send-for-signature`, w.broker.token);
    expect(s.body.sandbox).toBe(true);
    expect((await api('post', `/leases/${lease.id}/activate`, w.broker.token)).body.error.code).toBe('NOT_SIGNED');
    await sendWebhook('/esign', config.esignSecret, { id: 'es-1', type: 'envelope.completed', envelope_id: s.body.data.esign_envelope_id });
    expect((await api('post', `/leases/${lease.id}/activate`, w.broker.token)).body.error.code).toBe('DEPOSIT_REQUIRED');
  });
  test('full happy path: rent schedule generated, unit occupied, tenant promoted, activation idempotent', async () => {
    const { lease, res } = await activeLease(w);
    expect(res.status).toBe(200); expect(lease.status).toBe('active');
    const sched = await api('get', `/leases/${lease.id}/rent-schedule`, w.tenant.token);
    expect(sched.body.data).toHaveLength(6);
    expect(sched.body.data.map((r) => r.due_date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30']);
    expect(sched.body.summary.total_due).toBe(120000);
    expect((await pool.query('SELECT status FROM units WHERE id=$1', [w.unit.id])).rows[0].status).toBe('occupied');
    expect((await pool.query('SELECT role FROM users WHERE id=$1', [w.tenant.id])).rows[0].role).toBe('active_tenant');
    const again = await api('post', `/leases/${lease.id}/activate`, w.broker.token);
    expect(again.status).toBe(200); expect(again.body.alreadyActive).toBe(true);
    expect((await pool.query('SELECT count(*)::int n FROM rent_schedule')).rows[0].n).toBe(6);   // no duplicate schedule
  });
  test('listing disappears from public search once the unit is occupied', async () => {
    await activeLease(w, { desired_start: '2024-01-01', term_months: 60 });
    expect((await api('get', '/listings')).body.meta.total).toBe(0);
  });
  test('forged esign webhook is rejected; replayed webhook is a no-op', async () => {
    const lease = await draftLease(w);
    const s = await api('post', `/leases/${lease.id}/send-for-signature`, w.broker.token);
    const bad = await sendWebhook('/esign', 'not-the-secret', { id: 'evt-x1', type: 'envelope.completed', envelope_id: s.body.data.esign_envelope_id });
    expect(bad.status).toBe(401);
    const stale = await sendWebhook('/esign', config.esignSecret, { id: 'evt-x2', type: 'envelope.completed', envelope_id: s.body.data.esign_envelope_id }, Math.floor(Date.now() / 1000) - 3600);
    expect(stale.status).toBe(401);                                  // replay window
    const ok = await sendWebhook('/esign', config.esignSecret, { id: 'evt-x3', type: 'envelope.completed', envelope_id: s.body.data.esign_envelope_id });
    expect(ok.body.signed).toBe(true);
    const dup = await sendWebhook('/esign', config.esignSecret, { id: 'evt-x3', type: 'envelope.completed', envelope_id: s.body.data.esign_envelope_id });
    expect(dup.body.duplicate).toBe(true);
  });
  test('DB constraint: two overlapping ACTIVE leases are impossible even if the API is bypassed', async () => {
    await activeLease(w);
    await expect(pool.query(
      `INSERT INTO leases(unit_id,tenant_id,start_date,term_months,end_date,monthly_rent,status) VALUES ($1,$2,'2026-03-01',3,'2026-05-31',1000,'active')`, [w.unit.id, w.tenant2.id]))
      .rejects.toMatchObject({ code: '23P01' });
  });
  test('race: two overlapping drafts activated concurrently -> exactly one becomes active, other gets 409 LEASE_OVERLAP', async () => {
    const mk = async (tenant, start, end) => {
      const l = (await pool.query(`INSERT INTO leases(unit_id,tenant_id,start_date,term_months,end_date,monthly_rent,status,signed_at,esign_envelope_id) VALUES ($1,$2,$3,6,$4,20000,'pending_signature',now(),'sbx_env_x') RETURNING id`, [w.unit.id, tenant.id, start, end])).rows[0];
      await pool.query(`INSERT INTO deposits(lease_id,amount,status) VALUES ($1,0,'held')`, [l.id]);
      return l.id;
    };
    const a = await mk(w.tenant, '2026-01-01', '2026-06-30'), b = await mk(w.tenant2, '2026-03-01', '2026-08-31');
    const rs = await Promise.all([api('post', `/leases/${a}/activate`, w.broker.token), api('post', `/leases/${b}/activate`, w.broker.token)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(rs.find((r) => r.status === 409).body.error.code).toBe('LEASE_OVERLAP');
    expect((await pool.query(`SELECT count(*)::int n FROM leases WHERE status='active'`)).rows[0].n).toBe(1);
    expect((await pool.query('SELECT count(*)::int n FROM rent_schedule')).rows[0].n).toBe(6);   // the loser rolled back completely (no orphan schedule)
  });
  test('tenant and stranger visibility of a lease', async () => {
    const { lease } = await activeLease(w);
    expect((await api('get', `/leases/${lease.id}`, w.tenant.token)).status).toBe(200);
    expect((await api('get', `/leases/${lease.id}`, w.tenant2.token)).status).toBe(404);
    expect((await api('get', `/leases/${lease.id}`, w.stranger.token)).status).toBe(404);
    expect((await api('post', `/leases/${lease.id}/terminate`, w.tenant.token)).status).toBe(403);
  });
});

describe('renewal, termination, deposits (Assessment 12)', () => {
  test('renewal creates a gated draft starting the day after; no duplicate renewals; no overlap with current lease', async () => {
    const { lease } = await activeLease(w);
    const r = await api('post', `/leases/${lease.id}/renew`, w.broker.token).send({ term_months: 12, monthly_rent: 21000 });
    expect(r.status).toBe(201);
    expect(r.body.data.start_date).toBe('2026-07-31');            // original (6 months from 31 Jan, inclusive) ends 2026-07-30
    expect(r.body.data.status).toBe('draft');
    expect((await api('post', `/leases/${lease.id}/renew`, w.broker.token).send({ term_months: 12 })).body.error.code).toBe('RENEWAL_EXISTS');
    const s = await api('post', `/leases/${r.body.data.id}/send-for-signature`, w.broker.token);
    await sendWebhook('/esign', config.esignSecret, { id: 'renew-1', type: 'envelope.completed', envelope_id: s.body.data.esign_envelope_id });
    expect((await api('post', `/leases/${r.body.data.id}/activate`, w.broker.token)).status).toBe(200);
    expect((await pool.query(`SELECT count(*)::int n FROM leases WHERE status='active'`)).rows[0].n).toBe(2);
  });
  test('cannot renew a non-active lease', async () => {
    const lease = await draftLease(w);
    expect((await api('post', `/leases/${lease.id}/renew`, w.broker.token).send({ term_months: 6 })).status).toBe(409);
  });
  test('terminate frees the unit, cancels unpaid future rent; deposit settlement must balance to the cent', async () => {
    const { lease } = await activeLease(w, { desired_start: '2099-01-01' });
    expect((await api('post', `/leases/${lease.id}/deposit/settle`, w.owner.token).send({ refund_amount: 20000 })).status).toBe(409);   // lease still active
    expect((await api('post', `/leases/${lease.id}/terminate`, w.owner.token)).status).toBe(200);
    expect((await pool.query('SELECT status FROM units WHERE id=$1', [w.unit.id])).rows[0].status).toBe('vacant');
    expect((await pool.query(`SELECT count(*)::int n FROM rent_schedule WHERE status='cancelled'`)).rows[0].n).toBe(6);
    const bad = await api('post', `/leases/${lease.id}/deposit/settle`, w.owner.token).send({ refund_amount: 15000, deductions: [{ reason: 'Paint', amount: 4000 }] });
    expect(bad.status).toBe(422);
    const ok = await api('post', `/leases/${lease.id}/deposit/settle`, w.owner.token).send({ refund_amount: 15000, deductions: [{ reason: 'Paint', amount: 5000 }] });
    expect(ok.body.data.status).toBe('partially_refunded');
    expect((await api('post', `/leases/${lease.id}/deposit/settle`, w.owner.token).send({ refund_amount: 20000 })).status).toBe(409);   // already settled
  });
  test('cancelling a pending lease frees the dates for another applicant', async () => {
    const lease = await draftLease(w);
    const a2 = (await apply(w, w.tenant2)).body.data;
    expect((await approve(w, a2.id)).status).toBe(409);
    expect((await api('post', `/leases/${lease.id}/cancel`, w.broker.token)).status).toBe(200);
    expect((await approve(w, a2.id)).status).toBe(200);
  });
});

describe('regression: activation closes the unit listing (incident 1 root cause)', () => {
  test('after activation the listing is closed with history, and does not re-appear when the lease is terminated', async () => {
    const { lease } = await activeLease(w);
    expect((await pool.query('SELECT status FROM listings WHERE id=$1', [w.listing.id])).rows[0].status).toBe('closed');
    const hist = await api('get', `/listings/${w.listing.id}/history`, w.owner.token);
    expect(hist.body.data.map((h) => h.to_status)).toEqual(['draft', 'published', 'closed']);
    await api('post', `/leases/${lease.id}/terminate`, w.owner.token);
    expect((await api('get', '/listings')).body.meta.total).toBe(0);          // owner must consciously re-list
  });
});
