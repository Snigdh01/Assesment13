const { api, reset, world, close, activeLease, sendWebhook, payIntent, succeed, pool, config } = require('./helpers');
let w, lease, sched;
beforeEach(async () => {
  await reset(); w = await world();
  lease = (await activeLease(w)).lease;
  sched = (await api('get', `/leases/${lease.id}/rent-schedule`, w.tenant.token)).body.data;
});
afterAll(close);
const rent = (i = 0, amount = 20000) => ({ kind: 'rent', lease_id: lease.id, rent_schedule_id: sched[i].id, amount });

describe('payments & webhooks (Assessment 08/15 — sandbox)', () => {
  test('intent requires Idempotency-Key; replay returns the same intent; key reuse with other params -> 409', async () => {
    expect((await api('post', '/payments/intents', w.tenant.token).send(rent())).status).toBe(400);
    const a = await payIntent(w.tenant.token, rent(), 'pay-key-0001');
    expect(a.status).toBe(201); expect(a.body.sandbox).toBe(true);
    const b = await payIntent(w.tenant.token, rent(), 'pay-key-0001');
    expect(b.status).toBe(200); expect(b.body.data.id).toBe(a.body.data.id); expect(b.body.replayed).toBe(true);
    expect((await payIntent(w.tenant.token, rent(0, 5000), 'pay-key-0001')).body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await pool.query(`SELECT count(*)::int n FROM payments WHERE kind='rent'`)).rows[0].n).toBe(1);
  });
  test('concurrent identical requests with the same key create one payment', async () => {
    const rs = await Promise.all([1, 2, 3].map(() => payIntent(w.tenant.token, rent(1), 'pay-key-race1')));
    expect(rs.filter((r) => r.status === 201).length).toBeGreaterThanOrEqual(1);
    expect((await pool.query(`SELECT count(*)::int n FROM payments WHERE kind='rent' AND rent_schedule_id=$1`, [sched[1].id])).rows[0].n).toBe(1);
    expect(rs.every((r) => [200, 201, 409].includes(r.status))).toBe(true);
  });
  test('only the lease tenant may pay; other tenant gets 404; amount cannot exceed outstanding', async () => {
    expect((await payIntent(w.tenant2.token, rent(), 'pay-key-0002')).status).toBe(404);
    expect((await payIntent(w.tenant.token, rent(0, 25000), 'pay-key-0003')).status).toBe(422);
  });
  test('webhook: bad signature 401; valid success marks instalment paid exactly once even if delivered twice', async () => {
    const intent = (await payIntent(w.tenant.token, rent(), 'pay-key-0004')).body.data;
    const body = { id: 'evt-pay-100', type: 'payment.succeeded', provider_ref: intent.provider_ref, amount: 20000 };
    expect((await sendWebhook('/payments', 'wrong', body)).status).toBe(401);
    expect((await sendWebhook('/payments', config.paymentSecret, body)).body.status).toBe('succeeded');
    expect((await sendWebhook('/payments', config.paymentSecret, body)).body.duplicate).toBe(true);
    const row = (await pool.query('SELECT * FROM rent_schedule WHERE id=$1', [sched[0].id])).rows[0];
    expect(row.status).toBe('paid'); expect(row.paid_amount).toBe(20000);
  });
  test('a *different* event id for an already-settled payment is ignored (no double credit)', async () => {
    const intent = (await payIntent(w.tenant.token, rent(), 'pay-key-0005')).body.data;
    await succeed(intent);
    const again = await succeed(intent);
    expect(again.body.ignored).toMatch(/already succeeded/);
    expect((await pool.query('SELECT paid_amount FROM rent_schedule WHERE id=$1', [sched[0].id])).rows[0].paid_amount).toBe(20000);
  });
  test('INCIDENT: provider reports a different amount -> payment flagged mismatch, ledger untouched, audit entry written', async () => {
    const intent = (await payIntent(w.tenant.token, rent(), 'pay-key-0006')).body.data;
    const r = await succeed(intent, 15000);
    expect(r.body.status).toBe('mismatch');
    expect((await pool.query('SELECT paid_amount,status FROM rent_schedule WHERE id=$1', [sched[0].id])).rows[0]).toMatchObject({ paid_amount: 0, status: 'pending' });
    expect((await pool.query(`SELECT count(*)::int n FROM audit_log WHERE action='payment.mismatch'`)).rows[0].n).toBe(1);
  });
  test('partial payments accumulate; overpayment via two pending intents is rejected at apply time', async () => {
    const p1 = (await payIntent(w.tenant.token, rent(2, 12000), 'pay-key-0007')).body.data;
    const p2 = (await payIntent(w.tenant.token, rent(2, 12000), 'pay-key-0008')).body.data;     // each valid alone (<= 20000 outstanding)
    await succeed(p1);
    expect((await pool.query('SELECT status,paid_amount FROM rent_schedule WHERE id=$1', [sched[2].id])).rows[0]).toMatchObject({ status: 'partial', paid_amount: 12000 });
    expect((await succeed(p2)).body.status).toBe('rejected_overpay');
    expect((await pool.query('SELECT paid_amount FROM rent_schedule WHERE id=$1', [sched[2].id])).rows[0].paid_amount).toBe(12000);
  });
  test('failed payment leaves the instalment untouched and can be retried with a new key', async () => {
    const intent = (await payIntent(w.tenant.token, rent(3), 'pay-key-0009')).body.data;
    await sendWebhook('/payments', config.paymentSecret, { id: 'evt-fail-1', type: 'payment.failed', provider_ref: intent.provider_ref, amount: 20000 });
    expect((await pool.query('SELECT status FROM payments WHERE id=$1', [intent.id])).rows[0].status).toBe('failed');
    expect((await payIntent(w.tenant.token, rent(3), 'pay-key-0010')).status).toBe(201);
  });
  test('unknown provider_ref is acknowledged but ignored; malformed event -> 422', async () => {
    expect((await sendWebhook('/payments', config.paymentSecret, { id: 'evt-unk-1', type: 'payment.succeeded', provider_ref: 'sbx_pi_nothing', amount: 5 })).body.ignored).toBeTruthy();
    expect((await sendWebhook('/payments', config.paymentSecret, { id: 'e', type: 'bogus' })).status).toBe(422);
  });
  test('payment list is scoped: tenant sees own, owner sees property payments, other tenant sees none', async () => {
    await payIntent(w.tenant.token, rent(), 'pay-key-0011');
    expect((await api('get', '/payments', w.tenant.token)).body.meta.total).toBeGreaterThan(0);
    expect((await api('get', '/payments', w.owner.token)).body.meta.total).toBeGreaterThan(0);
    expect((await api('get', '/payments', w.tenant2.token)).body.meta.total).toBe(0);
  });
});
