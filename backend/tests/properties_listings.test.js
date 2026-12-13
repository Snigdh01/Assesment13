const { api, reset, world, close } = require('./helpers');
const analytics = require('../src/integrations/analyticsClient');
let w;
beforeAll(async () => { await reset(); w = await world(); }); afterAll(close);

describe('property authorization (Assessment 04)', () => {
  test('tenant cannot create properties (403); anonymous gets 401', async () => {
    expect((await api('post', '/properties', w.tenant.token).send({ name: 'x', address_line: 'y', city: 'z' })).status).toBe(403);
    expect((await api('post', '/properties').send({})).status).toBe(401);
  });
  test('unrelated broker cannot see the property (404, existence hidden)', async () => {
    expect((await api('get', `/properties/${w.prop.id}`, w.stranger.token)).status).toBe(404);
    expect((await api('get', `/properties/${w.prop.id}/units`, w.stranger.token)).status).toBe(404);
  });
  test('assigned broker can read + create units; facility manager can read but not create (403)', async () => {
    expect((await api('get', `/properties/${w.prop.id}`, w.broker.token)).body.data.access_level).toBe('broker');
    expect((await api('post', `/properties/${w.prop.id}/units`, w.broker.token).send({ unit_number: '102', bedrooms: 1, bathrooms: 1, monthly_rent: 9000 })).status).toBe(201);
    expect((await api('post', `/properties/${w.prop.id}/units`, w.fm.token).send({ unit_number: '103', bedrooms: 1, bathrooms: 1, monthly_rent: 9000 })).status).toBe(403);
  });
  test('only the owner can assign staff; staff must hold the matching role', async () => {
    expect((await api('post', `/properties/${w.prop.id}/staff`, w.broker.token).send({ user_id: w.stranger.id, staff_role: 'broker' })).status).toBe(403);
    expect((await api('post', `/properties/${w.prop.id}/staff`, w.owner.token).send({ user_id: w.tenant.id, staff_role: 'broker' })).status).toBe(400);
  });
  test('property list is scoped per user', async () => {
    expect((await api('get', '/properties', w.owner.token)).body.meta.total).toBe(1);
    expect((await api('get', '/properties', w.stranger.token)).body.meta.total).toBe(0);
    expect((await api('get', '/properties', w.admin.token)).body.meta.total).toBe(1);
  });
  test('unit occupancy cannot be set by hand', async () => {
    expect((await api('patch', `/units/${w.unit.id}`, w.owner.token).send({ status: 'occupied' })).status).toBe(400);
  });
  test('validation: negative rent and bad coordinates', async () => {
    expect((await api('post', `/properties/${w.prop.id}/units`, w.owner.token).send({ unit_number: 'Z', bedrooms: 1, bathrooms: 1, monthly_rent: -5 })).status).toBe(422);
    expect((await api('post', '/properties', w.owner.token).send({ name: 'x', address_line: 'y', city: 'z', latitude: 200 })).status).toBe(422);
  });
});

describe('listings & search (Assessments 02/06)', () => {
  test('public search returns only published + vacant listings, paginated, no owner data', async () => {
    const r = await api('get', '/listings?city=bhopal&pageSize=5');
    expect(r.status).toBe(200);
    expect(r.body.meta.total).toBe(1);
    expect(JSON.stringify(r.body)).not.toMatch(/owner_id/);
  });
  test('filters: rent range, bedrooms, text, sort', async () => {
    expect((await api('get', '/listings?minRent=30000')).body.meta.total).toBe(0);
    expect((await api('get', '/listings?bedrooms=3')).body.meta.total).toBe(0);
    expect((await api('get', '/listings?q=sunny&sort=rent_asc&maxRent=25000&bedrooms=2')).body.meta.total).toBe(1);
    expect((await api('get', '/listings?q=%25')).body.meta.total).toBe(0);       // wildcard chars are escaped
  });
  test('invalid query -> 422', async () => {
    expect((await api('get', '/listings?minRent=5&maxRent=1')).status).toBe(422);
    expect((await api('get', '/listings?pageSize=1000')).status).toBe(422);
  });
  test('draft listings are not publicly visible; publish needs a manager; double publish -> 409', async () => {
    const u2 = (await api('post', `/properties/${w.prop.id}/units`, w.owner.token).send({ unit_number: '201', bedrooms: 1, bathrooms: 1, monthly_rent: 9000 })).body.data;
    const l = (await api('post', `/units/${u2.id}/listings`, w.owner.token).send({ title: 'Draft one', available_from: '2026-06-01' })).body.data;
    expect((await api('get', `/listings/${l.id}`)).status).toBe(404);
    expect((await api('post', `/listings/${l.id}/publish`, w.tenant.token)).status).toBe(404);
    expect((await api('post', `/listings/${l.id}/publish`, w.owner.token)).status).toBe(200);
    expect((await api('post', `/listings/${l.id}/publish`, w.owner.token)).status).toBe(409);
    expect((await api('get', `/listings/${l.id}`)).body.data.is_available).toBe(true);
    const hist = await api('get', `/listings/${l.id}/history`, w.owner.token);
    expect(hist.body.data.map((h) => h.to_status)).toEqual(['draft', 'published']);
  });
  test('only one open listing per unit (DB constraint)', async () => {
    const r = await api('post', `/units/${w.unit.id}/listings`, w.owner.token).send({ title: 'Duplicate', available_from: '2026-06-01' });
    expect(r.status).toBe(409);
  });
  test('nearby search delegates to analytics service and merges distances', async () => {
    let seen;
    analytics._setFetch(async (url, opts) => {
      seen = { url, body: JSON.parse(opts.body) };
      return { ok: true, status: 200, json: async () => ({ results: seen.body.candidates.map((c) => ({ id: c.id, distance_km: 0.5 })), area: { count: seen.body.candidates.length, avg_rent: 20000 } }) };
    });
    const r = await api('get', '/search/nearby?lat=23.26&lng=77.41&radiusKm=5');
    expect(r.status).toBe(200);
    expect(r.body.data[0].distance_km).toBe(0.5);
    expect(seen.url).toMatch(/\/v1\/geo\/rank$/);
    expect((await api('get', '/search/nearby?lat=95&lng=0')).status).toBe(422);
  });
  test('analytics outage -> retried then safe 503 (no internals leaked)', async () => {
    let calls = 0;
    analytics._setFetch(async () => { calls++; throw new Error('ECONNREFUSED 10.0.0.5:8000'); });
    const r = await api('get', '/search/nearby?lat=23.26&lng=77.41&radiusKm=5');
    expect(r.status).toBe(503);
    expect(calls).toBe(3);
    expect(JSON.stringify(r.body)).not.toMatch(/10\.0\.0\.5|ECONNREFUSED/);
  });
  test('analytics timeout is enforced', async () => {
    analytics._setFetch((url, opts) => new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(new Error('aborted')))));
    const t = Date.now();
    const r = await api('get', '/search/nearby?lat=23.26&lng=77.41&radiusKm=5');
    expect(r.status).toBe(503);
    expect(Date.now() - t).toBeLessThan(3000);
  });
});
