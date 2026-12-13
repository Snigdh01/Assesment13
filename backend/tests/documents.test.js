const { api, reset, world, close, activeLease, pool } = require('./helpers');
let w, lease;
const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('synthetic test document')]).toString('base64');
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from('fake')]).toString('base64');
beforeAll(async () => { await reset(); w = await world(); lease = (await activeLease(w)).lease; }); afterAll(close);
const up = (token, over = {}) => api('post', '/documents', token).send({ kind: 'receipt', filename: 'r.pdf', mime_type: 'application/pdf', content_base64: pdf, lease_id: lease.id, ...over });

describe('document security (Assessments 04/15 — document exposure)', () => {
  let rid, idp, agr;
  test('tenant uploads receipt + id proof; manager uploads agreement', async () => {
    rid = (await up(w.tenant.token)).body.data.id;
    idp = (await up(w.tenant.token, { kind: 'id_proof', filename: 'id.png', mime_type: 'image/png', content_base64: png })).body.data.id;
    agr = (await up(w.broker.token, { kind: 'lease_agreement' })).body.data.id;
    expect([rid, idp, agr].every(Boolean)).toBe(true);
  });
  test('tenant cannot upload a lease agreement; broker cannot upload id proof', async () => {
    expect((await up(w.tenant.token, { kind: 'lease_agreement' })).status).toBe(403);
    expect((await up(w.broker.token, { kind: 'id_proof' })).status).toBe(403);
  });
  test('download works for the right people with safe headers', async () => {
    const r = await api('get', `/documents/${rid}/download`, w.tenant.token);
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/attachment/);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['cache-control']).toMatch(/no-store/);
    expect((await api('get', `/documents/${agr}/download`, w.tenant.token)).status).toBe(200);
    expect((await api('get', `/documents/${rid}/download`, w.broker.token)).status).toBe(200);
  });
  test('identity documents are not visible to brokers or facility managers; owner and tenant can read', async () => {
    expect((await api('get', `/documents/${idp}/download`, w.broker.token)).status).toBe(404);
    expect((await api('get', `/documents/${idp}/download`, w.fm.token)).status).toBe(404);
    expect((await api('get', `/documents/${idp}/download`, w.owner.token)).status).toBe(200);
    expect((await api('get', `/documents/${idp}/download`, w.tenant.token)).status).toBe(200);
  });
  test('another tenant / stranger / anonymous cannot download (404 / 401), and cannot list them either', async () => {
    for (const t of [w.tenant2, w.stranger]) {
      expect((await api('get', `/documents/${rid}/download`, t.token)).status).toBe(404);
      expect((await api('get', `/documents?lease_id=${lease.id}`, t.token)).body.data).toHaveLength(0);
    }
    expect((await api('get', `/documents/${rid}/download`)).status).toBe(401);
    expect((await api('get', `/documents?lease_id=${lease.id}`, w.tenant.token)).body.data.map((d) => d.id)).toEqual(expect.arrayContaining([rid, idp, agr]));
    expect((await api('get', `/documents?lease_id=${lease.id}`, w.broker.token)).body.data.map((d) => d.id)).not.toContain(idp);
  });
  test('upload to someone else\'s lease -> 404', async () => {
    expect((await up(w.tenant2.token)).status).toBe(404);
    expect((await up(w.stranger.token)).status).toBe(404);
  });
  test('content must match declared type; disallowed types and oversize rejected', async () => {
    expect((await up(w.tenant.token, { content_base64: png })).status).toBe(422);                 // png bytes declared as pdf
    expect((await up(w.tenant.token, { mime_type: 'text/html' })).status).toBe(422);
    const big = Buffer.concat([Buffer.from('%PDF'), Buffer.alloc(2 * 1024 * 1024 + 10)]).toString('base64');
    expect((await up(w.tenant.token, { content_base64: big })).status).toBe(422);
  });
  test('path-traversal filename is neutralised; storage key is server-generated', async () => {
    const r = await up(w.tenant.token, { filename: '../../etc/passwd' });
    expect(r.body.data.filename).toBe('passwd');
    const key = (await pool.query('SELECT storage_key FROM documents WHERE id=$1', [r.body.data.id])).rows[0].storage_key;
    expect(key).toMatch(/^[a-f0-9]{48}$/);
  });
  test('downloads are audited without logging content', async () => {
    const n = (await pool.query(`SELECT count(*)::int n FROM audit_log WHERE action='document.download'`)).rows[0].n;
    expect(n).toBeGreaterThan(0);
  });
});
