const { api, reset, world, close, activeLease, pool } = require('./helpers');
let w, lease;
beforeAll(async () => { await reset(); w = await world(); lease = (await activeLease(w)).lease; }); afterAll(close);
const body = (o = {}) => ({ unit_id: w.unit.id, title: 'Leaking tap', description: 'Kitchen tap leaks constantly', ...o });

describe('maintenance workflow (Assessment 07/12)', () => {
  let m;
  test('active tenant raises a request linked to their lease; other tenant and stranger cannot', async () => {
    const r = await api('post', '/maintenance', w.tenant.token).send(body({ priority: 'high' }));
    expect(r.status).toBe(201); expect(r.body.data.lease_id).toBe(lease.id); m = r.body.data;
    expect((await api('post', '/maintenance', w.tenant2.token).send(body())).status).toBe(404);
    expect((await api('post', '/maintenance', w.stranger.token).send(body())).status).toBe(404);
    expect((await api('post', '/maintenance', w.tenant.token).send(body({ title: 'x' }))).status).toBe(422);
  });
  test('visibility is scoped', async () => {
    expect((await api('get', '/maintenance', w.tenant.token)).body.meta.total).toBe(1);
    expect((await api('get', '/maintenance', w.fm.token)).body.meta.total).toBe(1);
    expect((await api('get', '/maintenance', w.tenant2.token)).body.meta.total).toBe(0);
    expect((await api('get', '/maintenance', w.stranger.token)).body.meta.total).toBe(0);
  });
  test('tenant cannot assign; manager assigns only a facility manager of this property', async () => {
    expect((await api('post', `/maintenance/${m.id}/assign`, w.tenant.token).send({ assignee_id: w.fm.id })).status).toBe(403);
    expect((await api('post', `/maintenance/${m.id}/assign`, w.broker.token).send({ assignee_id: w.tenant.id })).status).toBe(400);
    expect((await api('post', `/maintenance/${m.id}/assign`, w.broker.token).send({ assignee_id: w.fm.id })).body.data.status).toBe('assigned');
  });
  test('state machine: cannot skip steps; cost only on resolve; only assignee/manager progress it', async () => {
    expect((await api('post', `/maintenance/${m.id}/status`, w.fm.token).send({ status: 'resolved' })).status).toBe(409);       // must start first
    expect((await api('post', `/maintenance/${m.id}/status`, w.tenant.token).send({ status: 'in_progress' })).status).toBe(403);
    expect((await api('post', `/maintenance/${m.id}/status`, w.fm.token).send({ status: 'in_progress', cost: 10 })).status).toBe(400);
    expect((await api('post', `/maintenance/${m.id}/status`, w.fm.token).send({ status: 'in_progress' })).status).toBe(200);
    expect((await api('post', `/maintenance/${m.id}/status`, w.fm.token).send({ status: 'resolved', cost: 1500.5 })).body.data.cost).toBe(1500.5);
    expect((await api('post', `/maintenance/${m.id}/status`, w.fm.token).send({ status: 'closed' })).status).toBe(403);          // tenant/manager closes
    expect((await api('post', `/maintenance/${m.id}/status`, w.tenant.token).send({ status: 'closed' })).status).toBe(200);
    expect((await api('post', `/maintenance/${m.id}/status`, w.owner.token).send({ status: 'in_progress' })).status).toBe(409);   // closed is terminal
  });
  test('status changes are audited and notify the requester', async () => {
    expect((await pool.query(`SELECT count(*)::int n FROM audit_log WHERE entity='maintenance'`)).rows[0].n).toBeGreaterThanOrEqual(4);
    expect((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND type LIKE 'maintenance.%'`, [w.tenant.id])).rows[0].n).toBeGreaterThanOrEqual(3);
  });
  test('analytics endpoint: only managers; aggregates computed by the (stubbed) service from API-owned data', async () => {
    const analytics = require('../src/integrations/analyticsClient');
    let payload;
    analytics._setFetch(async (_u, o) => { payload = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({ occupancy_rate: 1 }) }; });
    expect((await api('get', `/analytics/properties/${w.prop.id}`, w.tenant.token)).status).toBe(404);
    expect((await api('get', `/analytics/properties/${w.prop.id}`, w.fm.token)).status).toBe(403);
    const r = await api('get', `/analytics/properties/${w.prop.id}?capRate=0.07`, w.owner.token);
    expect(r.status).toBe(200); expect(payload.maintenance_costs).toEqual([1500.5]); expect(payload.cap_rate).toBe(0.07);
    expect((await api('get', `/analytics/properties/${w.prop.id}?capRate=5`, w.owner.token)).status).toBe(422);
  });
});
