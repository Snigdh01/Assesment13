const { api, reset, close, user, request, app } = require('./helpers');
beforeAll(reset); afterAll(close);

describe('auth', () => {
  const creds = { email: 'new@example.test', password: 'LongEnough#1', name: 'New User', role: 'prospective_tenant' };
  test('register -> login -> me', async () => {
    expect((await api('post', '/auth/register').send(creds)).status).toBe(201);
    const l = await api('post', '/auth/login').send({ email: creds.email, password: creds.password });
    expect(l.status).toBe(200);
    expect(l.body.data.accessToken).toBeTruthy();
    const me = await api('get', '/auth/me', l.body.data.accessToken);
    expect(me.body.data.email).toBe(creds.email);
    expect(JSON.stringify(l.body)).not.toMatch(/password_hash/);
  });
  test('invalid input is rejected with field-level details', async () => {
    const r = await api('post', '/auth/register').send({ email: 'bad', password: 'short', name: '', role: 'owner' });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect(r.body.error.details.map((d) => d.field)).toEqual(expect.arrayContaining(['email', 'password', 'name']));
  });
  test('privileged roles cannot be self-registered', async () => {
    for (const role of ['admin', 'facility_manager', 'active_tenant']) {
      expect((await api('post', '/auth/register').send({ ...creds, email: `${role}@example.test`, role })).status).toBe(422);
    }
  });
  test('duplicate email -> 409', async () => {
    expect((await api('post', '/auth/register').send(creds)).status).toBe(409);
  });
  test('wrong password and unknown email give the same response (no enumeration)', async () => {
    const a = await api('post', '/auth/login').send({ email: creds.email, password: 'WrongPassword#1' });
    const b = await api('post', '/auth/login').send({ email: 'ghost@example.test', password: 'WrongPassword#1' });
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });
  test('refresh rotates; reusing an old refresh token revokes the whole family', async () => {
    const l = (await api('post', '/auth/login').send({ email: creds.email, password: creds.password })).body.data;
    const r1 = await api('post', '/auth/refresh').send({ refreshToken: l.refreshToken });
    expect(r1.status).toBe(200);
    const reuse = await api('post', '/auth/refresh').send({ refreshToken: l.refreshToken });
    expect(reuse.status).toBe(401);
    const afterTheft = await api('post', '/auth/refresh').send({ refreshToken: r1.body.data.refreshToken });
    expect(afterTheft.status).toBe(401);       // family revoked
  });
  test('logout revokes refresh token; logout-all revokes outstanding access tokens', async () => {
    const l = (await api('post', '/auth/login').send({ email: creds.email, password: creds.password })).body.data;
    await api('post', '/auth/logout').send({ refreshToken: l.refreshToken });
    expect((await api('post', '/auth/refresh').send({ refreshToken: l.refreshToken })).status).toBe(401);
    expect((await api('get', '/auth/me', l.accessToken)).status).toBe(200);
    expect((await api('post', '/auth/logout-all', l.accessToken)).status).toBe(204);
    expect((await api('get', '/auth/me', l.accessToken)).status).toBe(401);
  });
  test('missing, garbage and forged tokens are rejected', async () => {
    expect((await api('get', '/auth/me')).status).toBe(401);
    expect((await api('get', '/auth/me', 'garbage')).status).toBe(401);
    const jwt = require('jsonwebtoken');
    const u = await user('victim', 'owner');
    const forged = jwt.sign({ sub: u.id, role: 'admin', tv: 0 }, 'wrong-secret');
    expect((await api('get', '/auth/me', forged)).status).toBe(401);
    const none = jwt.sign({ sub: u.id, role: 'admin', tv: 0 }, '', { algorithm: 'none' });
    expect((await api('get', '/auth/me', none)).status).toBe(401);
  });
  test('role claim in token is ignored; DB role is authoritative', async () => {
    const jwt = require('jsonwebtoken'); const config = require('../src/config');
    const t = await user('lowly', 'prospective_tenant');
    const tok = jwt.sign({ sub: t.id, role: 'admin', tv: 0 }, config.jwtSecret);
    expect((await api('get', '/admin/users', tok)).status).toBe(403);
  });
});

describe('platform behaviour', () => {
  test('health, readiness and metrics', async () => {
    expect((await request(app).get('/health')).body.status).toBe('ok');
    expect((await request(app).get('/ready')).body.status).toBe('ready');
    const m = await request(app).get('/metrics');
    expect(m.text).toMatch(/propertysphere_http_requests_total/);
  });
  test('request id is generated and echoed; honours a valid incoming id', async () => {
    const a = await request(app).get('/health');
    expect(a.headers['x-request-id']).toMatch(/[0-9a-f-]{36}/);
    const b = await request(app).get('/health').set('X-Request-Id', 'client-req-12345');
    expect(b.headers['x-request-id']).toBe('client-req-12345');
  });
  test('unknown route -> consistent error envelope; malformed JSON -> 400; no stack traces', async () => {
    const n = await request(app).get('/nope');
    expect(n.status).toBe(404); expect(n.body.error.code).toBe('NOT_FOUND'); expect(n.body.error.requestId).toBeTruthy();
    const j = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{bad json');
    expect(j.status).toBe(400);
    expect(JSON.stringify(j.body)).not.toMatch(/at .*\.js/);
  });
  test('security headers present, x-powered-by absent', async () => {
    const r = await request(app).get('/health');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });
  test('invalid uuid in path -> 400, not 500', async () => {
    const t = await user('uuidtester', 'owner');
    expect((await api('get', '/properties/not-a-uuid', t.token)).status).toBe(400);
  });
});
