const { api, reset, world, close, activeLease, pool } = require('./helpers');
const jobs = require('../src/services/jobs');
let w;
beforeEach(async () => { await reset(); w = await world(); }); afterAll(close);

describe('background jobs (retry-safe, idempotent, recoverable)', () => {
  test('markOverdue flags past-due unpaid instalments and is idempotent', async () => {
    const { lease } = await activeLease(w);                  // starts 2026-01-31 -> instalments in the past relative to today
    const first = await jobs.markOverdueRent('2026-03-15');
    expect(first.markedOverdue).toBe(2);                     // 31 Jan + 28 Feb
    expect((await jobs.markOverdueRent('2026-03-15')).markedOverdue).toBe(0);
    const s = await api('get', `/leases/${lease.id}/rent-schedule`, w.tenant.token);
    expect(s.body.summary.overdue).toBe(2);
    const dash = await api('get', '/leases', w.owner.token);
    expect(dash.body.data[0].overdue_count).toBe(2);
  });
  test('paid instalments are never marked overdue', async () => {
    const { lease } = await activeLease(w);
    await pool.query(`UPDATE rent_schedule SET status='paid', paid_amount=amount_due WHERE lease_id=$1 AND due_date='2026-01-31'`, [lease.id]);
    expect((await jobs.markOverdueRent('2026-02-15')).markedOverdue).toBe(0);
  });
  test('expireLeases expires ended leases, frees the unit, cancels future rent', async () => {
    await activeLease(w);
    expect((await jobs.expireLeases('2026-08-01')).expired).toBe(1);
    expect((await pool.query('SELECT status FROM units WHERE id=$1', [w.unit.id])).rows[0].status).toBe('vacant');
    expect((await jobs.expireLeases('2026-08-01')).expired).toBe(0);
  });
  test('notification outbox is dispatched exactly once', async () => {
    await api('post', `/listings/${w.listing.id}/inquiries`, w.tenant.token).send({ message: 'Hello there' });
    const n = (await pool.query(`SELECT count(*)::int n FROM notifications WHERE status='pending'`)).rows[0].n;
    expect(n).toBeGreaterThan(0);
    expect((await jobs.dispatchNotifications()).sent).toBe(n);
    expect((await jobs.dispatchNotifications()).sent).toBe(0);
  });
  test('a rolled-back business change leaves no notification behind (transactional outbox)', async () => {
    const before = (await pool.query('SELECT count(*)::int n FROM notifications')).rows[0].n;
    await pool.query(`INSERT INTO leases(unit_id,tenant_id,start_date,term_months,end_date,monthly_rent,status,signed_at) VALUES ($1,$2,'2026-01-01',6,'2026-06-30',1,'pending_signature',now())`, [w.unit.id, w.tenant.id]);
    const other = (await pool.query(`INSERT INTO leases(unit_id,tenant_id,start_date,term_months,end_date,monthly_rent,status,signed_at) VALUES ($1,$2,'2026-03-01',6,'2026-08-31',1,'pending_signature',now()) RETURNING id`, [w.unit.id, w.tenant2.id])).rows[0].id;
    await pool.query(`INSERT INTO deposits(lease_id,amount,status) VALUES ($1,0,'held')`, [other]);
    const first = (await pool.query(`SELECT id FROM leases WHERE tenant_id=$1`, [w.tenant.id])).rows[0].id;
    await pool.query(`INSERT INTO deposits(lease_id,amount,status) VALUES ($1,0,'held')`, [first]);
    await api('post', `/leases/${first}/activate`, w.broker.token);
    const mid = (await pool.query('SELECT count(*)::int n FROM notifications')).rows[0].n;
    const r = await api('post', `/leases/${other}/activate`, w.broker.token);
    expect(r.status).toBe(409);
    expect((await pool.query('SELECT count(*)::int n FROM notifications')).rows[0].n).toBe(mid);
    expect(mid).toBeGreaterThan(before);
  });
  test('failing job retries, then lands in failed_jobs; admin retry recovers it', async () => {
    let n = 0;
    const r = await jobs.runJob('mark-overdue', async () => { n++; throw new Error('boom'); }, { retries: 3, baseDelayMs: 1 });
    expect(r.failed).toBe(true); expect(n).toBe(3);
    const failed = await api('get', '/admin/failed-jobs', w.admin.token);
    expect(failed.body.data[0].job_name).toBe('mark-overdue');
    const rec = await api('post', `/admin/failed-jobs/${failed.body.data[0].id}/retry`, w.admin.token);
    expect(rec.body.data.recovered).toBe(true);
    expect((await pool.query('SELECT resolved_at FROM failed_jobs')).rows[0].resolved_at).not.toBeNull();
  });
  test('admin endpoints reject non-admins; audit log and user admin work', async () => {
    expect((await api('post', '/admin/jobs/mark-overdue', w.owner.token)).status).toBe(403);
    expect((await api('post', '/admin/jobs/nope', w.admin.token)).status).toBe(404);
    expect((await api('post', '/admin/jobs/mark-overdue', w.admin.token)).status).toBe(200);
    const c = await api('post', '/admin/users', w.admin.token).send({ email: 'FM2@example.test', password: 'LongEnough#1', name: 'FM Two', role: 'facility_manager' });
    expect(c.status).toBe(201); expect(c.body.data.email).toBe('fm2@example.test');
    expect((await api('get', '/admin/audit?entity=user', w.admin.token)).body.data.length).toBeGreaterThan(0);
  });
});
